const mongoose = require('mongoose');

const RETRY_DELAY_MS = 5000;

// Fail fast when the database is down, instead of waiting in a queue.
// Routes check isDbUp() and answer 503 right away.
mongoose.set('bufferCommands', false);

function isDbUp() {
  // 1 = connected (see mongoose.ConnectionStates)
  return mongoose.connection.readyState === 1;
}

mongoose.connection.on('connected', () => console.log('[db] connected to MongoDB'));
mongoose.connection.on('disconnected', () => console.log('[db] lost connection to MongoDB'));
mongoose.connection.on('error', (err) => console.log(`[db] error: ${err.message}`));

// Keep trying until the first connection works.
// The service stays up the whole time, so /health can report "mongo: down".
// After the first connection, Mongoose reconnects by itself.
async function connectWithRetry(url) {
  while (true) {
    try {
      await mongoose.connect(url, { serverSelectionTimeoutMS: 5000 });
      return;
    } catch (err) {
      console.log(`[db] cannot connect: ${err.message}. Next try in ${RETRY_DELAY_MS / 1000} s`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

module.exports = { connectWithRetry, isDbUp, mongoose };
