import { describe, expect, it } from 'vitest'
import { getServerApiOrigin } from './server-api-origin'

describe('getServerApiOrigin', () => {
  it('uses the internal API for server requests even with a separate browser URL', () => {
    expect(
      getServerApiOrigin({
        API_INTERNAL_BASE_URL: 'http://api:4000/',
        NEXT_PUBLIC_API_BASE_URL: 'https://api.example.com',
      }),
    ).toBe('http://api:4000')
  })

  it('supports standalone setups with a configured API origin', () => {
    expect(getServerApiOrigin({ NEXT_PUBLIC_API_BASE_URL: 'https://api.example.com/' })).toBe(
      'https://api.example.com',
    )
  })

  it('uses the local backend when the browser sends same-origin requests', () => {
    expect(getServerApiOrigin({ API_INTERNAL_BASE_URL: '', NEXT_PUBLIC_API_BASE_URL: '' })).toBe(
      'http://127.0.0.1:4000',
    )
  })
})
