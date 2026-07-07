const express = require('express');
const path    = require('path');

const app  = express();
// 3005 so the HTTP preview can run alongside the HTTPS Tableau server (3004)
const PORT = process.env.PORT || 3005;

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`Mark Layers (HTTP dev preview) → http://localhost:${PORT}`);
});
