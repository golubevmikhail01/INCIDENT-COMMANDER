// Which release of orders is running. Both values are baked into the Docker image
// at build time (see Dockerfile), so a restart of the container never changes them.
// Only a new image changes them: that is a "release", and going back is a "rollback".

const VERSION = process.env.APP_VERSION || 'dev';

// Failure #3 "bad release": image 1.1 is built with BUG_MODE=1.
const BUG_MODE = process.env.BUG_MODE === '1';
const BUG_RATE = 0.3; // about 30% of new orders fail

// Called at the start of POST /orders, before anything is saved or reserved,
// so a failed order leaves nothing behind in the databases.
function maybeHitReleaseBug() {
  if (BUG_MODE && Math.random() < BUG_RATE) {
    // Pretends to be a bug in new code. The error handler turns it into a 500.
    throw new Error(`simulated bug in release ${VERSION}`);
  }
}

module.exports = { VERSION, BUG_MODE, maybeHitReleaseBug };
