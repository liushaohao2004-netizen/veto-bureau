import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';

// Run in a release-only prebuild tree. Secrets are read by Gradle, never by this script.
const path = realpathSync(process.argv[2] ?? join('android', 'app', 'build.gradle'));
if (!path.endsWith(sep + join('android', 'app', 'build.gradle'))) {
  throw new Error('请指定预构建生成的 android/app/build.gradle');
}
const original = readFileSync(path, 'utf8');
const source = original.replaceAll('\r\n', '\n');
const release = `        release {
            def requiredEnv = { String name ->
                def value = System.getenv(name)
                if (value == null || value.trim().isEmpty()) {
                    throw new GradleException("Missing signing variable: " + name)
                }
                return value
            }
            def signingFile = new File(requiredEnv("VETO_STORE_FILE"))
            def appRoot = rootProject.projectDir.parentFile.canonicalFile.toPath()
            if (!signingFile.isAbsolute() || !signingFile.isFile() ||
                signingFile.canonicalFile.toPath().startsWith(appRoot)) {
                throw new GradleException("VETO_STORE_FILE must be an existing absolute path outside the project")
            }
            storeFile signingFile
            storePassword requiredEnv("VETO_STORE_PASSWORD")
            keyAlias requiredEnv("VETO_KEY_ALIAS")
            keyPassword requiredEnv("VETO_KEY_PASSWORD")
        }`;
const section = '    signingConfigs {\n';
const template = '            signingConfig signingConfigs.debug';
const target = '            signingConfig signingConfigs.release';
const signed = source.includes(section + release + '\n');
const before = signed ? source.replace(section + release + '\n', section).replace(target, template) : source;
const rule = /(^        release \{\n(?:            \/\/[^\n]*\n)*)            signingConfig signingConfigs\.debug$/gm;
if (before.split(section).length !== 2 ||
    before.split(template).length !== 3 ||
    before.match(rule)?.length !== 1 ||
    before.includes('VETO_STORE_FILE') ||
    before.includes('signingConfigs.release')) {
  throw new Error('签名模板不匹配。请检查 Expo 预构建结果，不要分发调试签名包。');
}
const configured = before.replace(section, section + release + '\n').replace(rule, '$1' + target);
if (signed && source !== configured) throw new Error('已有签名配置异常，请检查 release 签名。');
if (!signed) writeFileSync(path, original.includes('\r\n') ? configured.replaceAll('\n', '\r\n') : configured);
console.log('已配置 release 签名。Gradle 将从环境读取项目外密钥库。');
