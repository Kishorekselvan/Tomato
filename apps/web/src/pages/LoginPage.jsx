import { useState } from 'react';
import { Activity, Eye, EyeOff, Lock, Mail, Navigation, ShieldCheck, Zap } from 'lucide-react';
import { api } from '../services/api.js';
import { useOps } from '../context/OpsContext.jsx';

export function LoginPage() {
  const { setToken } = useOps();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErr('');
    if (!email.trim() || !password) {
      setErr('Please enter both your email address and password.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.login(email.trim(), password);
      if (!res?.token) {
        throw new Error('Authentication response did not include an access token.');
      }
      setToken(res.token);
    } catch (error) {
      setErr(error.message || 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-layout">
      <section className="login-hero" aria-label="Tomato Live Overview">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: 'linear-gradient(135deg, #ef4444, #f97316)',
              display: 'grid',
              placeItems: 'center',
              fontWeight: 800,
              fontSize: 18,
              color: '#fff',
            }}
          >
            T
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 17 }}>Tomato Live</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Dispatch & Live Operations Platform</div>
          </div>
        </div>

        <div style={{ maxWidth: 480 }}>
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '4px 10px',
              borderRadius: 999,
              background: 'rgba(239,68,68,0.12)',
              border: '1px solid rgba(239,68,68,0.3)',
              color: '#fca5a5',
              fontSize: 12,
              fontWeight: 600,
              marginBottom: 18,
            }}
          >
            <Zap size={13} /> Real-Time Food Delivery Operations
          </div>
          <h1 style={{ margin: '0 0 14px', fontSize: 40, lineHeight: 1.12, letterSpacing: '-0.03em' }}>
            Deliver smarter.
            <br />
            Move faster.
          </h1>
          <p style={{ margin: '0 0 28px', fontSize: 15, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
            Coordinate city-scale food delivery with ACID-safe rider capacity, Redis GEO nearest-rider dispatch, live
            Socket.IO tracking, and deterministic Tomato Sense delay intelligence.
          </p>

          <div style={{ display: 'grid', gap: 12 }}>
            {[
              { icon: Navigation, title: 'Real-time order tracking', desc: 'Sub-second GPS ingestion and live Socket.IO + SSE streams.' },
              { icon: ShieldCheck, title: 'Intelligent rider dispatch', desc: 'Concurrent-safe capacity reservations with zero double assignments.' },
              { icon: Activity, title: 'Operational visibility', desc: 'Deterministic SLA delay detection and evidence-backed alerts.' },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  style={{
                    display: 'flex',
                    gap: 12,
                    padding: 12,
                    borderRadius: 10,
                    background: 'rgba(23, 34, 53, 0.72)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <span style={{ color: 'var(--accent-orange)', marginTop: 2 }}>
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{item.title}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>{item.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          Tomato Live Operations Console · Secured with JWT & RBAC
        </div>
      </section>

      <main className="login-form-pane">
        <div
          className="card"
          style={{
            width: '100%',
            maxWidth: 400,
            padding: 28,
            background: 'var(--bg-card)',
            borderRadius: 14,
          }}
        >
          <div style={{ marginBottom: 22 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  background: 'linear-gradient(135deg, #ef4444, #f97316)',
                  display: 'grid',
                  placeItems: 'center',
                  fontWeight: 800,
                  color: '#fff',
                }}
              >
                T
              </div>
              <span style={{ fontWeight: 700, fontSize: 16 }}>Tomato Live</span>
            </div>
            <h2 style={{ margin: '0 0 6px', fontSize: 22, fontWeight: 700 }}>Welcome back</h2>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
              Sign in with your administrator credentials to access live operations.
            </p>
          </div>

          {err && (
            <div
              role="alert"
              style={{
                background: 'rgba(248, 113, 113, 0.12)',
                border: '1px solid rgba(248, 113, 113, 0.35)',
                color: '#fca5a5',
                padding: '10px 12px',
                borderRadius: 8,
                marginBottom: 16,
                fontSize: 13,
              }}
            >
              {err}
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <label htmlFor="login-email" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 6 }}>
                Email address
              </label>
              <div style={{ position: 'relative' }}>
                <Mail
                  size={15}
                  aria-hidden="true"
                  style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
                />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="username"
                  placeholder="admin@tomato.live"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="input"
                  style={{ width: '100%', paddingLeft: 34 }}
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="login-password" style={{ display: 'block', fontSize: 12.5, fontWeight: 500, marginBottom: 6 }}>
                Password
              </label>
              <div style={{ position: 'relative' }}>
                <Lock
                  size={15}
                  aria-hidden="true"
                  style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
                />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input"
                  style={{ width: '100%', paddingLeft: 34, paddingRight: 38 }}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  style={{
                    position: 'absolute',
                    right: 8,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'transparent',
                    border: 0,
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    display: 'grid',
                    placeItems: 'center',
                    padding: 4,
                  }}
                >
                  {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>

            <button type="submit" className="btn btn-primary" disabled={submitting} style={{ height: 42, marginTop: 4 }}>
              {submitting ? 'Signing in...' : 'Sign In'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
