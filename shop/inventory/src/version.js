// Which release of inventory is running. Baked into the Docker image at build time
// (see Dockerfile). inventory has no releases yet, so it is always 1.0 in Docker.
const VERSION = process.env.APP_VERSION || 'dev';

module.exports = { VERSION };
