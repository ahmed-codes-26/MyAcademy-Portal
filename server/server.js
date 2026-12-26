const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
if (process.env.NODE_ENV === 'production') {
  const { allowedOrigins } = require('./config/security');
  const errors = require('./config/deployment')(process.env, allowedOrigins);
  if (errors.length) throw new Error(errors.join(' '));
}
const createApp = require('./app');
const connectDB = require('./config/db');

const PORT = process.env.PORT || 5000;
connectDB().then(() => {
  require('./services/monthlyBilling').schedule();
  createApp().listen(PORT, () => console.log(`Server running on port ${PORT}`));
});
