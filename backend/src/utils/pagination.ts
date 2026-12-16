export interface PaginationQuery {
  page: number
  limit: number
  skip: number
  sortBy: string
  sortOrder: 1 | -1
}

export function parsePagination(
  query: Record<string, unknown>,
  options: {
    allowedSortFields: readonly string[]
    defaultSortBy?: string
    defaultLimit?: number
    maxLimit?: number
  },
): PaginationQuery {
  const maxLimit = options.maxLimit ?? 100
  const defaultLimit = options.defaultLimit ?? 20
  const rawPage = Number(query.page ?? 1)
  const rawLimit = Number(query.limit ?? defaultLimit)

  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1
  const limit =
    Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, maxLimit) : defaultLimit

  const requestedSort = typeof query.sortBy === 'string' ? query.sortBy : ''
  const sortBy = options.allowedSortFields.includes(requestedSort)
    ? requestedSort
    : (options.defaultSortBy ?? options.allowedSortFields[0] ?? 'createdAt')

  const sortOrder = query.sortOrder === 'asc' ? 1 : -1

  return {
    page,
    limit,
    skip: (page - 1) * limit,
    sortBy,
    sortOrder,
  }
}

