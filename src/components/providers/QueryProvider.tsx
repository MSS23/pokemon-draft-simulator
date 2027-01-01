'use client'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useLayoutEffect, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { useAuth } from '@/contexts/AuthContext'

/** First key part of queries that answer every viewer the same. */
const SAME_FOR_EVERYONE = ['pokemon', 'pokemon-forms', 'prep-data', 'power-rules-pool']

// Load the devtools only in development, and lazily — this keeps the ~large
// devtools bundle out of the production client entirely.
const ReactQueryDevtools =
  process.env.NODE_ENV === 'development'
    ? dynamic(
        () => import('@tanstack/react-query-devtools').then((m) => m.ReactQueryDevtools),
        { ssr: false }
      )
    : () => null

export default function QueryProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const [queryClient] = useState(() =>
    new QueryClient({
      defaultOptions: {
        queries: {
          staleTime: 5 * 60 * 1000, // 5 minutes
          gcTime: 10 * 60 * 1000, // 10 minutes
          retry: (failureCount, error) => {
            // Don't retry on 404s
            if (error instanceof Error && error.message.includes('404')) {
              return false
            }
            // Retry up to 3 times for other errors
            return failureCount < 3
          },
          retryDelay: (attemptIndex) => Math.min(1000 * 2 ** attemptIndex, 30000),
        },
        mutations: {
          retry: false,
        },
      },
    })
  )

  // Row level security answers each viewer differently: sign-in, sign-out or an account switch drops every other
  // answer, running requests included, and mounted queries read again. Before paint, so nobody sees the last one's.
  const viewerId = useAuth().user?.id ?? null
  const lastViewer = useRef(viewerId)
  useLayoutEffect(() => {
    if (lastViewer.current === viewerId) return
    lastViewer.current = viewerId
    void queryClient.resetQueries({ predicate: query => !SAME_FOR_EVERYONE.includes(String(query.queryKey[0])) })
  }, [viewerId, queryClient])

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {process.env.NODE_ENV === 'development' && <ReactQueryDevtools initialIsOpen={false} />}
    </QueryClientProvider>
  )
}