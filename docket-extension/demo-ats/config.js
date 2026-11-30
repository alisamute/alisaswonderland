/* Where the Harvest client points. Today: the in-browser mock (test credentials below are only valid
   against the mock). To try a real Greenhouse sandbox later, change authUrl and baseUrl to
   https://auth.greenhouse.io/token and https://harvest.greenhouse.io/v3, and get credentials from your
   Greenhouse admin. Real credentials must never live in browser code: they belong on a Docket server. */
self.HARVEST_CONFIG = {
  authUrl: './api/token',
  baseUrl: './api/v3',
  clientId: 'docket-demo-client',
  clientSecret: 'docket-demo-secret',
};
