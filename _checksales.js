require('dotenv').config({ path: '/Users/kalra/Coding/betterbaskettech/.env' });
const { Client } = require('pg');
const c = new Client({ ssl: { rejectUnauthorized: false } });
c.connect()
  .then(() => c.query(`
    SELECT count(*) AS rows,
           min(timestamp_local) AS min_date,
           max(timestamp_local) AS max_date
    FROM customer.sales`))
  .then(r => {
    console.log('customer.sales:', JSON.stringify(r.rows[0]));
  })
  .catch(e => console.error('ERROR:', e.message))
  .finally(() => c.end());
