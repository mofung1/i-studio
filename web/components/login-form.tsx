'use client'

import { Eye, EyeOff } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { apiBaseUrl } from '@/lib/api'
import { defaultReturnPath, safeReturnPath } from '@/lib/navigation'
import { formatCredits } from '@/lib/credits'

export function LoginForm() {
  const searchParams = useSearchParams()
  const [ready, setReady] = useState(false)
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [registrationEnabled, setRegistrationEnabled] = useState(false)
  const [inviteRequired, setInviteRequired] = useState(false)
  const [inviteCode, setInviteCode] = useState('')
  const [signupGift, setSignupGift] = useState(0)
  const [creditName, setCreditName] = useState('积分')
  useEffect(() => {
    setReady(true)
    fetch(`${apiBaseUrl}/v1/operation-settings`)
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data) => {
        setRegistrationEnabled(data.registrationEnabled === true)
        setInviteRequired(data.registrationInviteRequired === true)
        setSignupGift(Number.isSafeInteger(data.signupGiftMinor) ? data.signupGiftMinor : 0)
        setCreditName(data.creditName || '积分')
      })
      .catch(() => setRegistrationEnabled(false))
  }, [])
  const [register, setRegister] = useState(false)
  const [notice, setNotice] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const submittingRef = useRef(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submittingRef.current) return
    const fields = new FormData(event.currentTarget)
    submittingRef.current = true
    setIsSubmitting(true)
    setNotice('')
    try {
      const response = await fetch(`${apiBaseUrl}/v1/auth/${register ? 'register' : 'login'}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          username: fields.get('username'),
          password: fields.get('password'),
          ...(register ? { inviteCode } : {}),
        }),
      })
      const data = (await response.json()) as { accessToken?: string; message?: string }
      if (!response.ok || !data.accessToken) throw new Error(data.message ?? '登录失败')
      window.localStorage.setItem('istudio-access-token', data.accessToken)
      const next = safeReturnPath(searchParams.get('next'))
      window.location.href = next && !next.startsWith('/admin') ? next : defaultReturnPath
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '请求失败，请稍后重试')
    } finally {
      submittingRef.current = false
      setIsSubmitting(false)
    }
  }

  return (
    <form className="auth-form" method="post" onSubmit={submit} aria-busy={isSubmitting}>
      <div className="auth-form-header">
        <h1>{register ? '创建账号' : '欢迎回来'}</h1>
        {register && <p className="auth-form-intro">填写账号信息，即刻开启创作。</p>}
      </div>

      {register && signupGift > 0 && (
        <p className="auth-gift">
          新账号注册赠送 {formatCredits(signupGift)} {creditName}，成功注册后自动到账。
        </p>
      )}

      <div className="auth-form-fields">
        <div className="auth-field">
          <label htmlFor="username">账号</label>
          <div className="auth-input-wrap">
            <input
              id="username"
              name="username"
              autoComplete="username"
              spellCheck={false}
              required
              minLength={3}
              maxLength={32}
              pattern="[A-Za-z0-9_]{3,32}"
              disabled={isSubmitting}
              placeholder="3–32 位字母、数字或下划线"
            />
          </div>
        </div>

        <div className="auth-field">
          <label htmlFor="password">密码</label>
          <div className="auth-input-wrap">
            <input
              id="password"
              name="password"
              type={passwordVisible ? 'text' : 'password'}
              autoComplete={register ? 'new-password' : 'current-password'}
              required
              minLength={8}
              maxLength={128}
              disabled={isSubmitting}
              placeholder="8–128 位"
            />
            <button
              className="auth-password-toggle"
              type="button"
              aria-label={passwordVisible ? '隐藏密码' : '显示密码'}
              aria-pressed={passwordVisible}
              disabled={isSubmitting}
              onClick={() => setPasswordVisible((visible) => !visible)}
            >
              {passwordVisible ? (
                <EyeOff size={17} aria-hidden="true" />
              ) : (
                <Eye size={17} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {register && inviteRequired && (
          <div className="auth-field">
            <label htmlFor="invite-code">邀请码</label>
            <div className="auth-input-wrap">
              <input
                id="invite-code"
                name="inviteCode"
                required
                autoComplete="off"
                maxLength={64}
                disabled={isSubmitting}
                value={inviteCode}
                onChange={(event) => setInviteCode(event.target.value)}
                placeholder="请输入管理员提供的邀请码"
              />
            </div>
          </div>
        )}
      </div>

      {notice && (
        <p className="auth-notice" role="alert">
          {notice}
        </p>
      )}

      <button className="auth-submit-btn" type="submit" disabled={!ready || isSubmitting}>
        {isSubmitting ? '提交中…' : register ? '创建并登录' : '登录'}
      </button>

      {registrationEnabled ? (
        <>
          <div className="auth-divider" aria-hidden="true">
            <span>{register ? '已有账号' : '还没有账号'}</span>
          </div>
          <button
            className="auth-switch"
            type="button"
            disabled={isSubmitting}
            onClick={() => {
              setRegister(!register)
              setPasswordVisible(false)
              setNotice('')
            }}
          >
            {register ? '返回登录' : '创建新账号'}
          </button>
        </>
      ) : (
        <p className="auth-registration-closed">暂未开放注册</p>
      )}
    </form>
  )
}
