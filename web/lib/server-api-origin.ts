export function getServerApiOrigin(env: NodeJS.ProcessEnv = process.env) {
  return (
    env.API_INTERNAL_BASE_URL ||
    env.NEXT_PUBLIC_API_BASE_URL ||
    'http://127.0.0.1:4000'
  ).replace(/\/+$/, '')
}
