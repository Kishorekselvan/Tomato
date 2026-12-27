import { GoogleGenAI } from '@google/genai';

const hasKey = Boolean(process.env.GEMINI_API_KEY);
const describeLive = hasKey ? describe : describe.skip;

describeLive('Gemini Live Integration (requires GEMINI_API_KEY)', () => {
  test('responds to a live generateContent request', async () => {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const res = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
      contents: 'Reply with the single word OK.',
    });
    expect(res.text).toBeTruthy();
  });
});
