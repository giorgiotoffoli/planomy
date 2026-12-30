'use client'

import { OptimisticMutationQueue } from './live-mutations'

// Shared across client route transitions and kept in memory only.
export const clientMutationQueue = new OptimisticMutationQueue()
