// Run this when working with Tableau Desktop: npm run tableau
// Serves HTTPS on port 3004 (required by Tableau Extensions API)
const express = require('express');
const https   = require('https');
const fs      = require('fs');
const path    = require('path');

const app = express();

app.use(express.static(path.join(__dirname, 'public')));

const certDir = __dirname;
const sslOptions = {
  key:  fs.readFileSync(path.join(certDir, 'localhost-key.pem')),
  cert: fs.readFileSync(path.join(certDir, 'localhost.pem')),
};

https.createServer(sslOptions, app).listen(3004, () => {
  console.log('Mark Layers (HTTPS) → https://localhost:3004');
  console.log('Load mark-layers.trex in Tableau to connect.');
});
