import {readFileSync, writeFileSync} from 'node:fs';

const id = process.env.BENCHARENA_D1_ID;
if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
  throw new Error('Set BENCHARENA_D1_ID to the provisioned D1 database ID.');
}
const origin = new URL(process.env.BENCHARENA_PUBLIC_ORIGIN || 'https://bencharena.org');
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') {
  throw new Error('Set BENCHARENA_PUBLIC_ORIGIN to an HTTPS origin.');
}
const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
config.d1_databases[0].database_id = id;
config.vars = {PUBLIC_ORIGIN: origin.origin};
writeFileSync('production.local.jsonc', JSON.stringify(config, null, 2));
