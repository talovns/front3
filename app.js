const contentDiv = document.getElementById('app-content');
const homeBtn = document.getElementById('home-btn');
const aboutBtn = document.getElementById('about-btn');
const enablePushBtn = document.getElementById('enable-push');
const disablePushBtn = document.getElementById('disable-push');

const navigationButtons = [homeBtn, aboutBtn];
const socket = typeof io === 'function' ? io() : null;

const NOTES_STORAGE_KEY = 'notes';
const PAGES = new Set(['home', 'about']);
const PUSH_PUBLIC_KEY = 'BDsABErF9EY3cYKJlaoy61L_1H2UDLMiP7IjmHGysIyI1wLArzxkc7CKc3zwjww6TeesED-JFxFoJuSpcl1omC8';

function setActiveButton(activePage) {
    navigationButtons.forEach(button => {
        button.classList.toggle('active', button.dataset.page === activePage);
    });
}

function createNoteId() {
    return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function normalizeNote(note) {
    if (typeof note === 'string') {
        return {
            id: createNoteId(),
            text: note,
            reminder: null
        };
    }

    if (!note || typeof note !== 'object') {
        return null;
    }

    const text = typeof note.text === 'string' ? note.text.trim() : '';
    if (!text) {
        return null;
    }

    const reminderValue = note.reminder ?? null;
    const reminderTimestamp = reminderValue === null ? null : Number(reminderValue);

    return {
        id: typeof note.id === 'string' || typeof note.id === 'number'
            ? String(note.id)
            : createNoteId(),
        text,
        reminder: Number.isFinite(reminderTimestamp) ? reminderTimestamp : null
    };
}

function getStoredNotes() {
    try {
        const storedValue = JSON.parse(localStorage.getItem(NOTES_STORAGE_KEY) || '[]');
        if (!Array.isArray(storedValue)) {
            return [];
        }

        return storedValue
            .map(normalizeNote)
            .filter(Boolean);
    } catch {
        return [];
    }
}

function saveStoredNotes(notes) {
    localStorage.setItem(NOTES_STORAGE_KEY, JSON.stringify(notes));
}

function formatReminderTime(timestamp) {
    return new Date(timestamp).toLocaleString('ru-RU');
}

function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding)
        .replace(/-/g, '+')
        .replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);

    for (let i = 0; i < rawData.length; i += 1) {
        outputArray[i] = rawData.charCodeAt(i);
    }

    return outputArray;
}

function showRealtimeToast(message) {
    const notification = document.createElement('div');
    notification.className = 'realtime-toast';
    notification.textContent = message;
    document.body.appendChild(notification);

    requestAnimationFrame(() => {
        notification.classList.add('visible');
    });

    setTimeout(() => {
        notification.classList.remove('visible');
        setTimeout(() => notification.remove(), 250);
    }, 3000);
}

function updatePushButtons(isSubscribed) {
    if (!enablePushBtn || !disablePushBtn) {
        return;
    }

    enablePushBtn.hidden = isSubscribed;
    disablePushBtn.hidden = !isSubscribed;
}

async function sendSubscriptionToServer(subscription) {
    const response = await fetch('/subscribe', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(subscription)
    });

    if (!response.ok) {
        throw new Error(`Subscribe failed: ${response.status}`);
    }

}

async function subscribeToPush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        return false;
    }

    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();

    if (!subscription) {
        subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(PUSH_PUBLIC_KEY)
        });
    }

    await sendSubscriptionToServer(subscription);
    updatePushButtons(true);
    return true;
}

async function unsubscribeFromPush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
        return false;
    }

    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();

    if (!subscription) {
        updatePushButtons(false);
        return true;
    }

    await fetch('/unsubscribe', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ endpoint: subscription.endpoint })
    });

    await subscription.unsubscribe();
    updatePushButtons(false);
    return true;
}

function renderNotes(list, emptyState, notes) {
    list.innerHTML = '';

    if (notes.length === 0) {
        emptyState.hidden = false;
        return;
    }

    emptyState.hidden = true;
    const fragment = document.createDocumentFragment();

    notes.forEach(note => {
        const item = document.createElement('li');
        item.className = 'note-card';

        const content = document.createElement('div');
        content.className = 'note-card__content';

        const text = document.createElement('span');
        text.className = 'note-card__text';
        text.textContent = note.text;
        content.appendChild(text);

        if (note.reminder) {
            const reminder = document.createElement('span');
            reminder.className = 'note-card__reminder';
            reminder.textContent = `Напоминание: ${formatReminderTime(note.reminder)}`;
            content.appendChild(reminder);
        }

        const deleteButton = document.createElement('button');
        deleteButton.className = 'note-delete-btn';
        deleteButton.type = 'button';
        deleteButton.dataset.id = note.id;
        deleteButton.setAttribute('aria-label', `Удалить заметку: ${note.text}`);
        deleteButton.textContent = 'Удалить';

        item.append(content, deleteButton);
        fragment.appendChild(item);
    });

    list.appendChild(fragment);
}

function initNotes() {
    const form = document.getElementById('note-form');
    const input = document.getElementById('note-input');
    const reminderForm = document.getElementById('reminder-form');
    const reminderInput = document.getElementById('reminder-text');
    const reminderTimeInput = document.getElementById('reminder-time');
    const list = document.getElementById('notes-list');
    const emptyState = document.getElementById('empty-state');

    if (!form || !input || !reminderForm || !reminderInput || !reminderTimeInput || !list || !emptyState) {
        return;
    }

    const syncNotes = notes => {
        saveStoredNotes(notes);
        renderNotes(list, emptyState, notes);
    };

    const storedNotes = getStoredNotes();
    saveStoredNotes(storedNotes);
    renderNotes(list, emptyState, storedNotes);

    const addNote = (text, reminderTimestamp = null) => {
        const normalizedText = text.trim();
        if (!normalizedText) {
            return false;
        }

        const note = {
            id: createNoteId(),
            text: normalizedText,
            reminder: reminderTimestamp
        };

        const notes = getStoredNotes();
        notes.push(note);
        syncNotes(notes);

        if (socket) {
            if (reminderTimestamp) {
                socket.emit('newReminder', {
                    id: note.id,
                    text: note.text,
                    reminderTime: reminderTimestamp
                });
            } else {
                socket.emit('newTask', {
                    id: note.id,
                    text: note.text,
                    timestamp: Date.now()
                });
            }
        }

        return true;
    };

    form.addEventListener('submit', event => {
        event.preventDefault();

        if (addNote(input.value)) {
            input.value = '';
            input.focus();
        }
    });

    reminderForm.addEventListener('submit', event => {
        event.preventDefault();

        const text = reminderInput.value.trim();
        const reminderTimestamp = Date.parse(reminderTimeInput.value);

        if (!text || !Number.isFinite(reminderTimestamp)) {
            return;
        }

        if (reminderTimestamp <= Date.now()) {
            alert('Выберите будущую дату и время для напоминания.');
            reminderTimeInput.focus();
            return;
        }

        if (addNote(text, reminderTimestamp)) {
            reminderInput.value = '';
            reminderTimeInput.value = '';
            reminderInput.focus();
        }
    });

    list.addEventListener('click', event => {
        const deleteButton = event.target.closest('.note-delete-btn');
        if (!deleteButton) {
            return;
        }

        const noteId = deleteButton.dataset.id;
        if (!noteId) {
            return;
        }

        const notes = getStoredNotes();
        const nextNotes = notes.filter(note => note.id !== noteId);

        if (nextNotes.length !== notes.length) {
            syncNotes(nextNotes);
        }
    });
}

async function loadContent(page) {
    if (!PAGES.has(page)) {
        return;
    }

    try {
        const response = await fetch(`/content/${page}.html`);
        if (!response.ok) {
            throw new Error(`Failed to load ${page}: ${response.status}`);
        }

        const html = await response.text();
        contentDiv.innerHTML = html;

        if (page === 'home') {
            initNotes();
        }
    } catch (error) {
        contentDiv.innerHTML = `
            <section class="page">
                <h2 class="page-title">Не удалось загрузить страницу</h2>
                <p class="page-error">Проверьте подключение к сети или обновите приложение позже.</p>
            </section>
        `;
        console.error(error);
    }
}

homeBtn.addEventListener('click', () => {
    setActiveButton('home');
    loadContent('home');
});

aboutBtn.addEventListener('click', () => {
    setActiveButton('about');
    loadContent('about');
});

if (socket) {
    socket.on('taskAdded', task => {
        showRealtimeToast(`Новая задача: ${task.text}`);
    });
}

setActiveButton('home');
loadContent('home');

if ('serviceWorker' in navigator) {
    window.addEventListener('load', async () => {
        try {
            const registration = await navigator.serviceWorker.register('/sw.js');
            console.log('Service Worker registered:', registration.scope);

            if (enablePushBtn && disablePushBtn) {
                if (!('PushManager' in window) || !('Notification' in window)) {
                    enablePushBtn.hidden = true;
                    disablePushBtn.hidden = true;
                    return;
                }

                const existingSubscription = await registration.pushManager.getSubscription();
                updatePushButtons(Boolean(existingSubscription));

                if (existingSubscription) {
                    await sendSubscriptionToServer(existingSubscription);
                }

                enablePushBtn.addEventListener('click', async () => {
                    if (Notification.permission === 'denied') {
                        alert('Уведомления запрещены. Разрешите их в настройках браузера.');
                        return;
                    }

                    if (Notification.permission === 'default') {
                        const permission = await Notification.requestPermission();
                        if (permission !== 'granted') {
                            alert('Необходимо разрешить уведомления.');
                            return;
                        }
                    }

                    try {
                        await subscribeToPush();
                    } catch (error) {
                        console.error('Push subscription failed:', error);
                    }
                });

                disablePushBtn.addEventListener('click', async () => {
                    try {
                        await unsubscribeFromPush();
                    } catch (error) {
                        console.error('Push unsubscription failed:', error);
                    }
                });
            }
        } catch (error) {
            console.error('Service Worker registration failed:', error);
        }
    });
}
