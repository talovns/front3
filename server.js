const express = require('express');
const https = require('https');
const fs = require('fs');
const socketIo = require('socket.io');
const webpush = require('web-push');
const bodyParser = require('body-parser');
const cors = require('cors');
const path = require('path');

const vapidKeys = {
    publicKey: 'BDsABErF9EY3cYKJlaoy61L_1H2UDLMiP7IjmHGysIyI1wLArzxkc7CKc3zwjww6TeesED-JFxFoJuSpcl1omC8',
    privateKey: 'i4gbUAfCG5iCJBal3ycS4DgHW4w6nRUZKegMr4IF2wU'
};

webpush.setVapidDetails(
    'mailto:student@example.com',
    vapidKeys.publicKey,
    vapidKeys.privateKey
);

const app = express();
const server = https.createServer({
    key: fs.readFileSync(path.join(__dirname, 'localhost+2-key.pem')),
    cert: fs.readFileSync(path.join(__dirname, 'localhost+2.pem'))
}, app);
const io = socketIo(server, {
    cors: {
        origin: '*',
        methods: ['GET', 'POST']
    }
});

app.use(cors());
app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, './')));

let subscriptions = [];
const reminders = new Map();

function upsertSubscription(subscription) {
    if (!subscription?.endpoint) {
        return false;
    }

    const exists = subscriptions.some(item => item.endpoint === subscription.endpoint);
    if (!exists) {
        subscriptions.push(subscription);
    }

    return true;
}

function formatPushError(error) {
    const parts = [];

    if (error?.statusCode) {
        parts.push(`HTTP ${error.statusCode}`);
    }

    if (error?.code) {
        parts.push(error.code);
    }

    if (error?.message) {
        parts.push(error.message);
    }

    if (error?.body) {
        parts.push(error.body);
    }

    return parts.length > 0 ? parts.join(': ') : 'Неизвестная ошибка web-push';
}

async function sendPushPayload(payloadObject) {
    const payload = JSON.stringify(payloadObject);
    const total = subscriptions.length;
    const results = await Promise.allSettled(
        subscriptions.map(subscription => webpush.sendNotification(subscription, payload))
    );

    const summary = {
        total,
        sent: 0,
        failed: 0,
        removed: 0,
        errors: []
    };

    subscriptions = subscriptions.filter((subscription, index) => {
        const result = results[index];

        if (result.status === 'fulfilled') {
            summary.sent += 1;
            return true;
        }

        summary.failed += 1;
        const statusCode = result.reason?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
            summary.removed += 1;
            return false;
        }

        summary.errors.push(formatPushError(result.reason));
        console.error('Push error:', result.reason);
        return true;
    });

    return summary;
}

async function notifySubscribers(task) {
    return sendPushPayload({
        title: 'Новая задача',
        body: task.text
    });
}

function scheduleReminder(reminder, delay, notificationTitle) {
    const timeoutId = setTimeout(async () => {
        try {
            await sendPushPayload({
                title: notificationTitle,
                body: reminder.text,
                reminderId: reminder.id
            });
        } catch (error) {
            console.error('Reminder notification failed:', error);
        } finally {
            const existingReminder = reminders.get(reminder.id);
            if (existingReminder) {
                reminders.set(reminder.id, {
                    ...existingReminder,
                    timeoutId: null
                });
            }
        }
    }, delay);

    reminders.set(reminder.id, {
        ...reminder,
        timeoutId
    });
}

io.on('connection', socket => {
    console.log('Клиент подключён:', socket.id);

    socket.on('newTask', async task => {
        const normalizedTask = {
            id: task?.id || `${Date.now()}`,
            text: task?.text || 'Новая задача',
            timestamp: task?.timestamp || Date.now(),
            senderId: socket.id
        };

        io.emit('taskAdded', normalizedTask);

        try {
            await notifySubscribers(normalizedTask);
        } catch (error) {
            console.error('Notification dispatch failed:', error);
        }
    });

    socket.on('newReminder', reminder => {
        const reminderTime = Number(reminder?.reminderTime);
        if (!Number.isFinite(reminderTime) || reminderTime <= Date.now()) {
            return;
        }

        const normalizedReminder = {
            id: reminder?.id ? String(reminder.id) : `${Date.now()}`,
            text: reminder?.text || 'Напоминание',
            reminderTime
        };

        const currentReminder = reminders.get(normalizedReminder.id);
        if (currentReminder?.timeoutId) {
            clearTimeout(currentReminder.timeoutId);
        }

        scheduleReminder(
            normalizedReminder,
            normalizedReminder.reminderTime - Date.now(),
            '!!! Напоминание'
        );
    });

    socket.on('disconnect', () => {
        console.log('Клиент отключён:', socket.id);
    });
});

app.post('/subscribe', (req, res) => {
    const saved = upsertSubscription(req.body);

    if (!saved) {
        res.status(400).json({ message: 'Некорректная подписка', count: subscriptions.length });
        return;
    }

    res.status(201).json({ message: 'Подписка сохранена', count: subscriptions.length });
});

app.post('/unsubscribe', (req, res) => {
    const { endpoint } = req.body || {};
    subscriptions = subscriptions.filter(subscription => subscription.endpoint !== endpoint);
    res.status(200).json({ message: 'Подписка удалена', count: subscriptions.length });
});

app.post('/snooze', (req, res) => {
    const reminderId = typeof req.query.reminderId === 'string' ? req.query.reminderId : '';
    const reminder = reminders.get(reminderId);

    if (!reminder) {
        res.status(404).json({ message: 'Напоминание не найдено' });
        return;
    }

    if (reminder.timeoutId) {
        clearTimeout(reminder.timeoutId);
    }

    const updatedReminder = {
        ...reminder,
        reminderTime: Date.now() + 5 * 60 * 1000
    };

    scheduleReminder(updatedReminder, 5 * 60 * 1000, 'Напоминание отложено');
    res.status(200).json({ message: 'Напоминание отложено на 5 минут' });
});

const PORT = 3001;
server.listen(PORT, () => {
    console.log(`Сервер запущен на https://localhost:${PORT}`);
});
