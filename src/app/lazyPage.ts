import { createElement, lazy, useState, type ComponentType } from "react";

export type LazyPage<P extends object> = ComponentType<P> & { preload: () => Promise<void> };

/**
 * A code-split page. `preload()` fetches its chunk ahead of time; a page whose chunk is already
 * loaded renders immediately instead of suspending, so the prerendered HTML is not replaced by a
 * loading message on the first render. The component chosen at mount stays fixed for that mount.
 */
export function lazyPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): LazyPage<P> {
  let loaded: ComponentType<P> | undefined;
  let pending: Promise<void> | undefined;
  const preload = (): Promise<void> => {
    pending ??= load().then((module) => { loaded = module.default; });
    return pending;
  };
  const Lazy = lazy(async () => {
    await preload();
    return { default: loaded! };
  });
  function Page(props: P) {
    const [Component] = useState<ComponentType<P>>(() => loaded ?? Lazy);
    return createElement(Component, props);
  }
  return Object.assign(Page, { preload });
}
