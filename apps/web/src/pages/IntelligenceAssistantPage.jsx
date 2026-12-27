import { useState } from 'react';
import { Bot, Send, Wrench } from 'lucide-react';
import { api } from '../services/api.js';
import { useOps } from '../context/OpsContext.jsx';
import { PageHeader } from '../components/PageHeader.jsx';
import { StatusBadge } from '../components/StatusBadge.jsx';

const SUGGESTED_QUESTIONS = [
  'Where is my order?',
  'Why is my order delayed?',
  'When will my order arrive?',
  'Show my order timeline',
];

export function IntelligenceAssistantPage() {
  const { token, overview } = useOps();
  const orders = overview?.recent_orders || overview?.orders || [];
  const [orderId, setOrderId] = useState(() => orders[0]?.id || '');
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [messages, setMessages] = useState([]);
  const [conversationByOrder, setConversationByOrder] = useState({});
  const [latestResponse, setLatestResponse] = useState(null);

  const effectiveOrderId = orderId || orders[0]?.id || '';
  const activeConversationId = effectiveOrderId ? conversationByOrder[effectiveOrderId] : undefined;

  const sendQuestion = async (text) => {
    if (loading) return;
    const q = text.trim();
    if (!q || !effectiveOrderId) {
      setErr(!effectiveOrderId ? 'Select or enter an Order ID first.' : 'Enter a question.');
      return;
    }
    setErr('');
    setLoading(true);
    setMessages((prev) => [...prev, { role: 'user', text: q, orderId: effectiveOrderId, at: new Date().toLocaleTimeString() }]);
    setQuestion('');

    try {
      const res = await api.askIntelligence(token, q, effectiveOrderId, activeConversationId);
      if (res.conversation_id) {
        setConversationByOrder((prev) => ({ ...prev, [effectiveOrderId]: res.conversation_id }));
      }
      setLatestResponse(res);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.answer,
          intent: res.intent,
          provider: res.ai_provider,
          toolsUsed: res.tools_used || [],
          at: new Date(res.generated_at || Date.now()).toLocaleTimeString(),
        },
      ]);
    } catch (error) {
      setErr(error.message);
    } finally {
      setLoading(false);
    }
  };

  const resetConversation = () => {
    setMessages([]);
    setLatestResponse(null);
    setErr('');
    if (effectiveOrderId) {
      setConversationByOrder((prev) => {
        const next = { ...prev };
        delete next[effectiveOrderId];
        return next;
      });
    }
  };

  return (
    <div className="page-container">
      <PageHeader
        title="Tomato Intelligence Assistant"
        subtitle="Gemini-powered conversational support grounded in verified MongoDB & Redis tool calls."
        actions={
          <button type="button" className="btn btn-sm" onClick={resetConversation} disabled={loading || messages.length === 0}>
            New Conversation
          </button>
        }
      />

      <div className="split-grid">
        <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 14, minHeight: 500 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', paddingBottom: 12, borderBottom: '1px solid var(--border)' }}>
            <label htmlFor="intel-order-select" style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
              Order Context:
            </label>
            {orders.length > 0 ? (
              <select
                id="intel-order-select"
                className="select"
                value={effectiveOrderId}
                onChange={(e) => setOrderId(e.target.value)}
                style={{ flex: 1, minWidth: 200 }}
              >
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.id} ({o.status})
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="intel-order-select"
                className="input"
                placeholder="Paste 24-char Order ID..."
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
                style={{ flex: 1, minWidth: 200 }}
              />
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {SUGGESTED_QUESTIONS.map((q) => (
              <button key={q} type="button" className="btn btn-sm" disabled={loading || !effectiveOrderId} onClick={() => sendQuestion(q)}>
                {q}
              </button>
            ))}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: '8px 0' }}>
            {messages.length === 0 ? (
              <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--text-secondary)', maxWidth: 380 }}>
                <Bot size={28} style={{ color: 'var(--accent-orange)', marginBottom: 8 }} />
                <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Ask about any order</div>
                <div style={{ fontSize: 13, marginTop: 4 }}>
                  Gemini selects controlled backend tools and answers strictly from verified order telemetry.
                </div>
              </div>
            ) : (
              messages.map((m, i) => (
                <div
                  key={i}
                  style={{
                    alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                    maxWidth: '85%',
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: m.role === 'user' ? 'rgba(239, 68, 68, 0.16)' : 'var(--bg-elevated)',
                    border: `1px solid ${m.role === 'user' ? 'rgba(239, 68, 68, 0.35)' : 'var(--border)'}`,
                  }}
                >
                  <div style={{ fontSize: 13.5 }}>{m.text}</div>
                  {m.role === 'assistant' && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8, alignItems: 'center' }}>
                      <StatusBadge status="PLACED" label={m.intent} />
                      {(m.toolsUsed || []).map((t) => (
                        <span key={t} className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Wrench size={11} /> {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
            {loading && <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>Executing controlled support tools...</div>}
          </div>

          {err && (
            <div role="alert" style={{ color: '#fca5a5', fontSize: 13 }}>
              {err}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(question);
            }}
            style={{ display: 'flex', gap: 8 }}
          >
            <input
              className="input"
              placeholder="Ask about order status, rider location, ETA, or delay..."
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-primary" disabled={loading || !effectiveOrderId}>
              <Send size={15} /> Ask
            </button>
          </form>
        </div>

        <div className="card">
          <h3 style={{ margin: '0 0 12px', fontSize: 15 }}>Verified Facts & Tool Output</h3>
          {!latestResponse ? (
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Ask a question to inspect the classified intent, executed server tools, and verified facts payload.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>CLASSIFIED INTENT</div>
                <div style={{ marginTop: 4 }}><StatusBadge status="PLACED" label={latestResponse.intent} /></div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>TOOLS EXECUTED</div>
                <div className="mono" style={{ fontSize: 12, marginTop: 4 }}>
                  {(latestResponse.tools_used || []).join(', ')}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>VERIFIED FACTS JSON</div>
                <pre
                  className="mono"
                  style={{
                    margin: 0,
                    padding: 12,
                    borderRadius: 8,
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border)',
                    fontSize: 11.5,
                    overflowX: 'auto',
                  }}
                >
                  {JSON.stringify(latestResponse.facts, null, 2)}
                </pre>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
