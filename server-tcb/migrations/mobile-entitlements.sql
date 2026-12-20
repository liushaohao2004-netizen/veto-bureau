  -- Only the signed-in owner can receive a server-confirmed grant. The HTTP app
  -- never accepts this operation from a client or exposes a general SQL handler.
  WHEN 'mobile_status','start_legacy_claim' THEN
    IF action='start_legacy_claim' THEN
      UPDATE users SET check_original=true WHERE user_id=uid;
    END IF;
    RETURN jsonb_build_object('user_id',uid,'check_original',(SELECT check_original FROM users WHERE user_id=uid),
      'lifetime',EXISTS(SELECT 1 FROM entitlements WHERE user_id=uid));
  WHEN 'confirmed_legacy_grant' THEN
    IF (args->>'user_id') IS DISTINCT FROM uid THEN RETURN '{"error":"forbidden"}'; END IF;
    INSERT INTO entitlements(user_id,lifetime,granted_ms) VALUES(uid,1,(args->>'now')::bigint)
      ON CONFLICT(user_id) DO NOTHING;
    RETURN jsonb_build_object('user_id',uid,'lifetime',true);
