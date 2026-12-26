export default {
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/apps/api/tests/jest.env.js'],
  testMatch: ['**/apps/api/tests/**/*.test.js'],
  transform: {},
  testTimeout: 60000,
  verbose: true,
};
