/**
 * The parts of core that enhanced/features-random-button.js looks for while it loads (item-ahead.ts travels in it), for a
 * test of the random button alone. features-item-ahead.test.mjs loads the real ones.
 */
export const everyPageCore = () => ({
  api: { manager: { usePrepared() {} } },
  lifecycle: { register: () => ({ addListener() {} }) },
  navigation: { onNavigate() {} },
});
