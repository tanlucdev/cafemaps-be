export function cafeChatSchema(properties: object) {
  return {
    anyOf: [
      {
        type: 'object',
        additionalProperties: false,
        properties,
        required: Object.keys(properties),
      },
      {
        type: 'object',
        additionalProperties: false,
        required: ['action', 'answer'],
        properties: {
          action: { type: 'string', enum: ['chat'] },
          answer: { type: 'string', maxLength: 420 },
        },
      },
    ],
  };
}
