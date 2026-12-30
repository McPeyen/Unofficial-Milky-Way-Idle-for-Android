// The chat as a sheet

/** For the other parts. `mwa-chat` on window says that isOpen, unread or hasNew changed. */
const chat = app.chat = {
    open() { if (!chatOpen()) press(chatToggle()); },
    close() { if (chatOpen()) press(chatToggle()); },
    toggle() { if (chat.isOpen) chat.close(); else chat.open(); },
    get isOpen() { return chatOpen(); },
    unread: 0, // whispers and mentions
    hasNew: false, // anything else
};
