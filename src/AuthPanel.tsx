import { useState } from 'react'
import type { FormEvent } from 'react'
import type { User } from '@supabase/supabase-js'
import { getSupabaseClient } from './supabase'
import { ErrorNotice } from './components'

export function AuthPanel({ user }: { user?: User }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const guest = user?.is_anonymous

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const auth = getSupabaseClient().auth
      if (guest) {
        const linked = await auth.updateUser({ email: email.trim() })
        if (linked.error) throw linked.error
        if (linked.data.user?.is_anonymous) {
          setPassword('')
          setNotice('Confirma el correo en tu bandeja de entrada. Después vuelve a Cuenta para establecer la contraseña.')
          return
        }
        const result = await auth.updateUser({ password })
        if (result.error) throw result.error
        setNotice('Cuenta vinculada. Tus proyectos conservan el mismo propietario.')
      } else if (user) {
        const result = await auth.updateUser({ password })
        if (result.error) throw result.error
        setNotice('Contraseña actualizada.')
      } else if (mode === 'register') {
        const result = await auth.signUp({ email: email.trim(), password })
        if (result.error) throw result.error
        if (!result.data.session) setNotice('Confirma tu correo para iniciar sesión.')
      } else {
        const result = await auth.signInWithPassword({ email: email.trim(), password })
        if (result.error) throw result.error
      }
      setPassword('')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'No se pudo completar la autenticación.')
    } finally { setBusy(false) }
  }

  async function enterGuest() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await getSupabaseClient().auth.signInAnonymously()
      if (result.error) throw result.error
    } catch (error) {
      setError(error instanceof Error ? error.message : 'No se pudo iniciar la sesión temporal.')
    } finally { setBusy(false) }
  }

  return <div className="page">
    <section className="panel auth-panel">
      <h1>{guest ? 'Vincular cuenta' : user ? 'Mi cuenta' : mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}</h1>
      <p>{guest ? 'Vincula un correo para conservar el acceso a tus proyectos desde otros dispositivos.' : user ? user.email : 'Accede a tu espacio privado de InWU.'}</p>
      <form className="wizard-fields" onSubmit={submit}>
        {(!user || guest) && <label className="field">Correo electrónico
          <input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} />
        </label>}
        <label className="field">Contraseña
          <input type="password" autoComplete={!user && mode === 'login' ? 'current-password' : 'new-password'} required minLength={!user && mode === 'login' ? 1 : 8} value={password} onChange={event => setPassword(event.target.value)} />
        </label>
        <button className="button button-primary" type="submit" disabled={busy}>{busy ? 'Procesando…' : guest ? 'Vincular cuenta' : user ? 'Actualizar contraseña' : mode === 'login' ? 'Entrar' : 'Registrarme'}</button>
      </form>
      {!user && <div className="wizard-fields">
        <button type="button" className="button" disabled={busy} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); setNotice('') }}>{mode === 'login' ? 'Crear una cuenta' : 'Ya tengo una cuenta'}</button>
        <button type="button" className="button button-ghost" disabled={busy} onClick={() => void enterGuest()}>Continuar como invitado</button>
        <p className="field-hint">Una sesión invitada se conserva en este navegador. Vincula una cuenta antes de cerrar sesión para recuperar tus proyectos.</p>
      </div>}
      {error && <ErrorNotice>{error}</ErrorNotice>}
      {notice && <p role="status">{notice}</p>}
      <a className="wizard-text-link" href="#/inicio">Volver al inicio</a>
    </section>
  </div>
}
