import { redirect } from 'next/navigation'

import { defaultReturnPath } from '@/lib/navigation'

export default function LegacyHomePage() {
  redirect(defaultReturnPath)
}
