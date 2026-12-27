import { expect, it } from 'vitest';

// WebKit keeps a failed <link rel="modulepreload"> failed until the tab closes, so lazy imports get none.
it('adds no script preload to a lazy import', async () => {
  const { default: config } = await import('../../../../vite.config.js');
  const { resolveDependencies } = config.build.modulePreload;
  const deps = ['assets/Sheet-a.js', 'assets/react-b.js', 'assets/Sheet-a.css'];
  expect(resolveDependencies('a', deps, { hostType: 'js' })).toEqual(['assets/Sheet-a.css']);
  expect(resolveDependencies('a', deps, { hostType: 'html' })).toEqual(deps);
});
