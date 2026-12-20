-- The provider's publishable key can outlive the trial. Limit the service proof separately.
ALTER TABLE veto_bureau.rpc_access
  ADD COLUMN valid_until timestamptz NOT NULL DEFAULT (now() + interval '90 days');

-- Only this named RPC is exposed to PostgREST. No caller-supplied SQL or schema names.
CREATE FUNCTION public.veto_bureau_preview(proof text, action text, args jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, veto_bureau, pg_temp AS $rpc$
DECLARE
  uid text;
  peer text;
  result jsonb;
  item approvals%ROWTYPE;
  stamp bigint;
  state text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM rpc_access WHERE valid_until > now()
      AND digest=encode(sha256(convert_to(proof,'UTF8')),'hex')) THEN
    RAISE EXCEPTION 'denied' USING ERRCODE='42501';
  END IF;

  IF action='register' THEN
    INSERT INTO users(user_id,code,nickname,avatar,token_hash,recovery_hash)
    VALUES (args->>'user_id',args->>'code',args->>'nickname',args->>'avatar',args->>'token_hash',args->>'recovery_hash')
    ON CONFLICT (code) DO NOTHING RETURNING user_id INTO uid;
    IF NOT FOUND THEN RETURN '{"collision":true}'; END IF;
  ELSIF action='recover' THEN
    UPDATE users SET token_hash=args->>'token_hash', recovery_hash=args->>'recovery_hash'
      WHERE recovery_hash=args->>'old_hash' RETURNING user_id INTO uid;
    IF NOT FOUND THEN RETURN '{"error":"recovery"}'; END IF;
  ELSE
    SELECT user_id INTO uid FROM users WHERE token_hash=args->>'token_hash';
    IF NOT FOUND THEN RETURN '{"error":"expired"}'; END IF;
  END IF;

  CASE action
  WHEN 'register','recover','profile' THEN
    IF action='profile' THEN
      UPDATE users SET nickname=args->>'nickname' WHERE user_id=uid;
    END IF;
    SELECT jsonb_build_object('user_id',user_id,'code',code,'nickname',nickname,'avatar',avatar)
      INTO result FROM users WHERE user_id=uid;
    RETURN result;
  WHEN 'rotate' THEN
    UPDATE users SET recovery_hash=args->>'recovery_hash' WHERE user_id=uid AND token_hash=args->>'token_hash';
    IF NOT FOUND THEN RETURN '{"error":"expired"}'; END IF;
  WHEN 'lookup','request' THEN
    SELECT user_id, jsonb_build_object('nickname',nickname,'avatar',avatar)
      INTO peer,result FROM users WHERE code=args->>'code';
    IF NOT FOUND THEN RETURN '{"error":"unknown"}'; END IF;
    IF action='lookup' THEN RETURN result; END IF;
    IF uid=peer THEN RETURN '{"error":"self"}'; END IF;
    INSERT INTO friendships(id,sender,recipient,message)
      VALUES (args->>'id',uid,peer,args->>'message') ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN '{"error":"duplicate"}'; END IF;
    RETURN jsonb_build_object('id',args->>'id');
  WHEN 'friends' THEN
    SELECT jsonb_build_object(
      'friends',coalesce(jsonb_agg(info ORDER BY ordinal DESC) FILTER (WHERE accepted),'[]'),
      'outgoing',coalesce(jsonb_agg(info ORDER BY ordinal DESC) FILTER (WHERE NOT accepted AND sender=uid),'[]'),
      'incoming',coalesce(jsonb_agg(info ORDER BY ordinal DESC) FILTER (WHERE NOT accepted AND sender<>uid),'[]'))
    INTO result FROM (
      SELECT f.ordinal,f.accepted,f.sender,jsonb_build_object(
        'id',f.id,'message',f.message,'user_id',u.user_id,'nickname',u.nickname,'avatar',u.avatar,'code',u.code,
        'remark',CASE WHEN f.sender=uid THEN f.sender_remark ELSE f.recipient_remark END) AS info
      FROM friendships f JOIN users u ON u.user_id=CASE WHEN f.sender=uid THEN f.recipient ELSE f.sender END
      WHERE uid IN (f.sender,f.recipient)
    ) AS list;
    RETURN result;
  WHEN 'accept','reject','remove','remark' THEN
    IF action='accept' THEN
      UPDATE friendships SET accepted=true WHERE id=args->>'id' AND recipient=uid AND NOT accepted;
    ELSIF action='reject' THEN
      DELETE FROM friendships WHERE id=args->>'id' AND recipient=uid AND NOT accepted;
    ELSIF action='remove' THEN
      DELETE FROM friendships WHERE id=args->>'id' AND uid IN (sender,recipient) AND accepted;
    ELSE
      UPDATE friendships SET
        sender_remark=CASE WHEN sender=uid THEN args->>'remark' ELSE sender_remark END,
        recipient_remark=CASE WHEN recipient=uid THEN args->>'remark' ELSE recipient_remark END
      WHERE id=args->>'id' AND uid IN (sender,recipient) AND accepted;
    END IF;
    IF NOT FOUND THEN RETURN '{"error":"missingFriend"}'; END IF;
  WHEN 'send','decide' THEN
    -- The clock row lock also serializes retries before the idempotency check.
    SELECT last_ms INTO STRICT stamp FROM cursor_clock WHERE singleton FOR UPDATE;
    stamp := greatest(stamp+1,(args->>'now')::bigint);
    IF action='send' THEN
      SELECT * INTO item FROM approvals WHERE sender_id=uid AND client_slip_id=args->>'client_slip_id';
      IF FOUND THEN
        IF NOT to_jsonb(item) @> (args - ARRAY['token_hash','now','cloud_id']) THEN RETURN '{"error":"changed"}'; END IF;
      ELSE
        peer := args->>'friend_user_id';
        PERFORM 1 FROM friendships WHERE accepted AND ((sender=uid AND recipient=peer) OR (sender=peer AND recipient=uid)) FOR SHARE;
        IF NOT FOUND THEN RETURN '{"error":"notFriends"}'; END IF;
        INSERT INTO approvals(cloud_id,sender_id,client_slip_id,friend_user_id,title,price_fen,category,reason,
          photo_data_url,created_ms,updated_ms)
        VALUES(args->>'cloud_id',uid,args->>'client_slip_id',peer,args->>'title',(args->>'price_fen')::bigint,
          args->>'category',args->>'reason',args->>'photo_data_url',(args->>'created_ms')::bigint,stamp)
        RETURNING * INTO item;
      END IF;
    ELSE
      SELECT * INTO item FROM approvals WHERE cloud_id=args->>'cloud_id' FOR UPDATE;
      IF NOT FOUND THEN RETURN '{"error":"missingSlip"}'; END IF;
      IF item.friend_user_id<>uid THEN RETURN '{"error":"forbidden"}'; END IF;
      IF item.status<>'pending' THEN RETURN '{"error":"closed"}'; END IF;
      IF args->>'seal' NOT IN ('standard','round') AND NOT EXISTS (SELECT 1 FROM entitlements WHERE user_id=uid) THEN
        RETURN '{"error":"locked"}';
      END IF;
      UPDATE approvals SET status=args->>'decision',comment=args->>'comment',seal=args->>'seal',
        angle_deg=(args->>'angle_deg')::double precision,decided_ms=(args->>'decided_ms')::bigint,updated_ms=stamp
      WHERE cloud_id=item.cloud_id AND status='pending' AND friend_user_id=uid RETURNING * INTO STRICT item;
    END IF;
    UPDATE cursor_clock SET last_ms=stamp WHERE singleton AND item.updated_ms=stamp;
    RETURN to_jsonb(item) || jsonb_build_object('photo_data_url',NULL,
      'sender_name',(SELECT nickname FROM users WHERE user_id=item.sender_id));
  WHEN 'sync','inbox' THEN
    SELECT jsonb_build_object('approvals',coalesce(jsonb_agg(info ORDER BY updated_ms),'[]')) INTO result FROM (
      SELECT a.updated_ms, to_jsonb(a) || jsonb_build_object('sender_name',u.nickname,
        'photo_data_url',CASE WHEN action='inbox' THEN a.photo_data_url END) AS info
      FROM approvals a JOIN users u ON a.sender_id=u.user_id
      WHERE a.updated_ms>(args->>'since')::bigint AND
        ((action='inbox' AND a.friend_user_id=uid) OR (action='sync' AND a.sender_id=uid))
      ORDER BY a.updated_ms LIMIT 13
    ) AS page;
    RETURN result;
  WHEN 'entitlements' THEN
    RETURN jsonb_build_object('user_id',uid,'lifetime',EXISTS(SELECT 1 FROM entitlements WHERE user_id=uid));
  WHEN 'redeem' THEN
    UPDATE redemption_codes SET status='used',redeemed_by_user_id=uid,redeemed_ms=(args->>'now')::bigint
      WHERE code_hash=args->>'code_hash' AND status='unused';
    IF FOUND THEN state:='granted';
    ELSE
      SELECT redeemed_by_user_id INTO peer FROM redemption_codes WHERE code_hash=args->>'code_hash' AND status='used';
      IF NOT FOUND THEN RETURN '{"status":"invalid"}'; END IF;
      IF peer<>uid THEN RETURN '{"status":"code_used_by_other"}'; END IF;
      state:='already_owned';
    END IF;
    INSERT INTO entitlements(user_id,lifetime,granted_ms) VALUES(uid,1,(args->>'now')::bigint)
      ON CONFLICT(user_id) DO NOTHING;
    RETURN jsonb_build_object('user_id',uid,'status',state);
  ELSE RAISE EXCEPTION 'unsupported';
  END CASE;
  RETURN '{"ok":true}';
END $rpc$;
REVOKE ALL ON FUNCTION public.veto_bureau_preview(text,text,jsonb) FROM PUBLIC, authenticated, anon;
GRANT EXECUTE ON FUNCTION public.veto_bureau_preview(text,text,jsonb) TO anon;
