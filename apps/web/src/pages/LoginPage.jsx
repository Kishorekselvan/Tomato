import { useState } from 'react';
import { loginAdmin } from '../services/api.js';
import { useOps } from '../context/OpsContext.jsx';

export function LoginPage() {
  const { setToken } = useOps();
  const [email, setEmail] = useState('admin@tomato.live');
  const [password, setPassword] = useState('TomatoLive123!');
  const [err, setErr] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      const res = await loginAdmin(email, password);
      setToken(res.token);
    } catch (error) {
      setErr(error.message);
    }
  };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <form
        onSubmit={handleSubmit}
        style={{ width: 380, background: '#111827', border: '1px solid #1f2937', borderRadius: 12, padding: 24 }}
      >
        <h2 style={{ marginTop: 0 }}>Tomato Live Ops</h2>
        <p style={{ color: '#9ca3af', fontSize: 14 }}>Sign in with an ADMIN account (or paste a JWT).</p>
        {err && <div style={{ color: '#f87171', marginBottom: 12, fontSize: 13 }}>{err}</div>}
        <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>Email</label>
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          style={{ width: '100%', padding: 10, marginBottom: 12, borderRadius: 6, border: '1px solid #374151', background: '#0b0f17', color: '#fff' }}
        />
        <label style={{ display: 'block', fontSize: 12, marginBottom: 4 }}>Password</label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ width: '100%', padding: 10, marginBottom: 16, borderRadius: 6, border: '1px solid #374151', background: '#0b0f17', color: '#fff' }}
        />
        <button
          type="submit"
          style={{ width: '100%', padding: 10, borderRadius: 6, border: 0, background: '#ef4444', color: '#fff', fontWeight: 600, cursor: 'pointer' }}
        >
          Sign In
        </button>
      </form>
    </div>
  );
}
