export function useBilling() {
  return {
    canAccess: () => true,
    getLimit: () => 100,
    getUsage: () => 4,
    getRemaining: () => 96,
    entitlements: { plan: { code: 'basic' } },
    plans: [{ code: 'basic', name: 'Basic' }],
    refetchBilling: async () => {},
    loading: false,
  };
}

const longAnswer = `## A worked example\n\nNEXA keeps each paragraph readable while the response streams. Here is a longer explanation with enough content to check independent conversation scrolling.\n\n### The idea\n\nFor a quadratic equation **ax² + bx + c = 0**, the discriminant is **b² − 4ac**. It tells us how many real roots the equation has.\n\n\`\`\`js\nfunction discriminant(a, b, c) {\n  return b * b - 4 * a * c;\n}\n\`\`\`\n\n${'A useful study habit is to explain each step in your own words, then check it against a worked example. '.repeat(18)}`;

export const api = {
  getNexaConversations: async () => ({ conversations: [
    { id: 'conversation-1', title: 'Quadratic equations', updated_at: new Date().toISOString() },
    { id: 'conversation-2', title: 'Cellular respiration', updated_at: new Date(Date.now() - 86400000).toISOString() },
  ] }),
  getNexaMessages: async () => ({ messages: [
    { id: 'user-saved', sender: 'user', content: 'Can you explain quadratic equations?', created_at: new Date().toISOString() },
    { id: 'assistant-saved', sender: 'assistant', content: longAnswer, created_at: new Date().toISOString() },
  ] }),
  deleteNexaConversation: async () => ({ success: true }),
  streamNexaChat: async () => {
    const encoder = new TextEncoder();
    const chunks = [
      { type: 'start', conversationId: 'conversation-new' },
      { type: 'token', token: '## Step-by-step\n\n' },
      { type: 'token', token: 'First, identify the key idea.\n\n' },
      { type: 'token', token: '```js\nconst answer = 42;\n```\n\n' },
      { type: 'token', token: 'Then connect it to your course material.' },
      { type: 'done', messageId: 'assistant-new', fullContent: '## Step-by-step\n\nFirst, identify the key idea.\n\n```js\nconst answer = 42;\n```\n\nThen connect it to your course material.' },
    ];
    let index = 0;
    const body = new ReadableStream({
      async pull(controller) {
        if (index >= chunks.length) return controller.close();
        await new Promise((resolve) => setTimeout(resolve, index === 0 ? 550 : 140));
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunks[index++])}\n\n`));
      },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  },
};

export const syncEngine = { subscribe: () => () => {}, publish: () => {} };
export const SYNC_EVENTS = { BILLING_UPDATED: 'billing-updated' };
