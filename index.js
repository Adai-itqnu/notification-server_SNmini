/**
 * FCM Push Notification Server for MiniSocialNetwork
 * With auto-delete invalid tokens
 */
require('dotenv').config();
const admin = require('firebase-admin');
const express = require('express');
const cors = require('cors');

// Initialize Firebase Admin
const serviceAccount = require('./serviceAccountKey.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});

const db = admin.firestore();
const messaging = admin.messaging();

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;

const processedMessages = new Set();
const processedNotifications = new Set();

// ==================== HELPER FUNCTIONS ====================

async function getUserFcmToken(userId) {
  try {
    const userDoc = await db.collection('users').doc(userId).get();
    if (userDoc.exists) {
      return userDoc.data().fcmToken;
    }
  } catch (error) {
    console.error(`Error getting FCM token for user ${userId}:`, error);
  }
  return null;
}

async function getUserDisplayName(userId) {
  try {
    const userDoc = await db.collection('users').doc(userId).get();
    if (userDoc.exists) {
      return userDoc.data().displayName || 'Người dùng';
    }
  } catch (error) {
    console.error(`Error getting display name for user ${userId}:`, error);
  }
  return 'Người dùng';
}

/**
 * Xóa FCM token lỗi khỏi Firestore
 */
async function removeInvalidToken(userId) {
  try {
    await db.collection('users').doc(userId).update({
      fcmToken: admin.firestore.FieldValue.delete(),
      fcmTokenUpdatedAt: admin.firestore.FieldValue.delete(),
    });
    console.log(`🗑️ Removed invalid token for user: ${userId}`);
  } catch (error) {
    console.error(`Error removing token for ${userId}:`, error);
  }
}

/**
 * Send FCM notification với auto-delete invalid token
 */
async function sendNotification(userId, token, title, body, data = {}) {
  if (!token) {
    console.log(`⚠️ No FCM token for user ${userId}`);
    return false;
  }

  const message = {
    token: token,
    notification: {
      title: title,
      body: body,
    },
    data: {
      ...data,
      click_action: 'FLUTTER_NOTIFICATION_CLICK',
    },
    android: {
      priority: 'high',
      notification: {
        channelId: 'high_importance_channel',
        priority: 'high',
        defaultSound: true,
        defaultVibrateTimings: true,
      },
    },
  };

  try {
    const response = await messaging.send(message);
    console.log('✅ Notification sent:', title, '-', body);
    return true;
  } catch (error) {
    console.error('❌ Error sending notification:', error.message);
    
    // Tự động xóa token lỗi
    if (error.code === 'messaging/invalid-registration-token' ||
        error.code === 'messaging/registration-token-not-registered' ||
        error.message.includes('not found')) {
      console.log(`🔄 Auto-removing invalid token for user: ${userId}`);
      await removeInvalidToken(userId);
    }
    return false;
  }
}

// ==================== MESSAGE LISTENER ====================

function listenForNewMessages() {
  console.log('📩 Listening for new messages...');

  db.collection('chats').onSnapshot((snapshot) => {
    snapshot.docChanges().forEach(async (change) => {
      if (change.type === 'modified') {
        const chatData = change.doc.data();
        const chatId = change.doc.id;
        const lastMessage = chatData.lastMessage;
        const lastSenderId = chatData.lastMessageSenderId;
        const participants = chatData.participants || [];

        if (processedMessages.has(`${chatId}_${lastMessage}`)) return;
        processedMessages.add(`${chatId}_${lastMessage}`);
        
        if (processedMessages.size > 1000) {
          const entries = Array.from(processedMessages);
          entries.slice(0, 500).forEach(e => processedMessages.delete(e));
        }

        if (!lastMessage || !lastSenderId) return;

        const senderName = await getUserDisplayName(lastSenderId);

        for (const participantId of participants) {
          if (participantId === lastSenderId) continue;

          const token = await getUserFcmToken(participantId);
          if (token) {
            const messageBody = lastMessage.includes('[IMAGE]') 
              ? '📷 Đã gửi một hình ảnh' 
              : lastMessage;

            await sendNotification(
              participantId,
              token,
              `💬 Tin nhắn từ ${senderName}`,
              messageBody,
              { type: 'message', chatId: chatId, senderId: lastSenderId }
            );
          }
        }
      }
    });
  }, (error) => {
    console.error('Error listening to chats:', error);
  });
}

// ==================== NOTIFICATION LISTENER ====================

function listenForNewNotifications() {
  console.log('🔔 Listening for new notifications...');

  db.collection('notifications')
    .where('isRead', '==', false)
    .onSnapshot((snapshot) => {
      snapshot.docChanges().forEach(async (change) => {
        if (change.type === 'added') {
          const notifData = change.doc.data();
          const notifId = change.doc.id;

          if (processedNotifications.has(notifId)) return;
          processedNotifications.add(notifId);

          if (processedNotifications.size > 1000) {
            const entries = Array.from(processedNotifications);
            entries.slice(0, 500).forEach(e => processedNotifications.delete(e));
          }

          const recipientId = notifData.toUserId;
          const type = notifData.type;
          const message = notifData.message || 'Thông báo mới';

          if (!recipientId) return;

          const token = await getUserFcmToken(recipientId);
          if (!token) return;

          let title = 'Thông báo';
          switch (type) {
            case 'like': title = '❤️ Lượt thích mới'; break;
            case 'comment': title = '💬 Bình luận mới'; break;
            case 'follow': title = '👤 Người theo dõi mới'; break;
            case 'share': title = '🔄 Chia sẻ mới'; break;
          }

          await sendNotification(
            recipientId,
            token,
            title,
            message,
            { type: type, notificationId: notifId }
          );
        }
      });
    }, (error) => {
      console.error('Error listening to notifications:', error);
    });
}

// ==================== EXPRESS ROUTES ====================

app.get('/', (req, res) => {
  res.json({ 
    status: 'running',
    service: 'FCM Notification Server',
    timestamp: new Date().toISOString()
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy' });
});

app.post('/send', async (req, res) => {
  const { userId, title, body } = req.body;
  
  if (!userId || !title || !body) {
    return res.status(400).json({ error: 'Missing userId, title, or body' });
  }

  const token = await getUserFcmToken(userId);
  if (!token) {
    return res.status(404).json({ error: 'User has no FCM token' });
  }

  const success = await sendNotification(userId, token, title, body);
  res.json({ success, message: success ? 'Notification sent' : 'Failed to send' });
});

// ==================== START SERVER ====================

app.listen(PORT, () => {
  console.log('');
  console.log('===========================================');
  console.log('  FCM Notification Server');
  console.log('  MiniSocialNetwork');
  console.log('===========================================');
  console.log(`🚀 Server running on port ${PORT}`);
  console.log('');

  listenForNewMessages();
  listenForNewNotifications();

  console.log('');
  console.log('✅ Server ready! Listening for Firestore changes...');
  console.log('');
});