// The chat is already answering: the screen waits or joins that turn instead of showing a failure. It recognizes this by
// `codigo`, never by the sentence, which changes with the language.
export const busyChat = (message) => Object.assign(new Error(message), { status: 503, codigo: 'chat-busy' });
