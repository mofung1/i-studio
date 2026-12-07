import { redirect } from 'next/navigation'
import { personalPromptLibraryUrl } from '@/lib/studio-navigation'

export default async function PromptsPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string }>
}) {
  const { kind } = await searchParams
  redirect(personalPromptLibraryUrl(kind === 'preset' ? 'preset' : 'prompt'))
}
