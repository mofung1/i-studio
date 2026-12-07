import { AssetLibraryWorkspace } from './asset-library-workspace'

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; kind?: string }>
}) {
  const { view, kind } = await searchParams
  const activeView = view === 'prompts' || view === 'tasks' || view === 'uploads' ? view : 'images'
  return <AssetLibraryWorkspace view={activeView} kind={kind === 'preset' ? 'preset' : 'prompt'} />
}
