'use client'

import Link, { useLinkStatus } from 'next/link'
import type { ComponentProps } from 'react'

function PendingNavigation() {
  const { pending } = useLinkStatus()
  return (
    <i
      className="studio-navigation-pending"
      aria-hidden="true"
      data-pending={pending || undefined}
    />
  )
}

export function StudioNavigationLink({
  children,
  className,
  ...props
}: ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      className={className ? `studio-navigation-link ${className}` : 'studio-navigation-link'}
    >
      {children}
      <PendingNavigation />
    </Link>
  )
}
