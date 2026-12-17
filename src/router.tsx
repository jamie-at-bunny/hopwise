import { QueryClient } from '@tanstack/react-query'
import { createRouter } from '@tanstack/react-router'
import { setupRouterSsrQueryIntegration } from '@tanstack/react-router-ssr-query'
import { DefaultCatchBoundary, NotFound } from '#/components/errors'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000 } },
  })

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: 'intent',
    defaultPreloadStaleTime: 0,
    defaultErrorComponent: DefaultCatchBoundary,
    defaultNotFoundComponent: NotFound,
  })

  setupRouterSsrQueryIntegration({ router, queryClient })

  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
  interface StaticDataRouteOption {
    /** Set false on a dashboard page that renders its own chrome (course builder). */
    adminShell?: boolean
    /** Set false on a storefront page that renders its own chrome (lesson player). */
    storefrontShell?: boolean
    /** `minimal` hides All access / account links (sign-in page). */
    storefrontNav?: 'full' | 'minimal'
    /** Main area background on a storefront page (sign-in uses `grey`). */
    storefrontSurface?: 'white' | 'grey'
  }
}
