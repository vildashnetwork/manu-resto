import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Modal, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Btn, Empty, useLoad, screenStyle,
} from '../src/components/ui';
import AIMessageContent from '../src/components/AIMessageContent';
import {
  createAIThread, deleteAIThread, getAIThread, getAIThreads, sendAIMessage,
} from '../src/api/repo';
import { fmtDateTime, uid } from '../src/utils';
import { colors, radius, shadow } from '../src/theme';

const SOURCE_LABELS = {
  get_business_summary: 'Business totals',
  search_customers: 'Customer search',
  get_customer_history: 'Customer history',
  search_products: 'Product and stock lookup',
  get_sales: 'Sales records',
  get_expenses: 'Expense records',
  get_stock_movements: 'Stock movements',
  get_business_trend: 'Business trend',
  get_recent_email_notifications: 'Email notifications',
};

const STARTERS = [
  'How much cash did we collect today?',
  'Which customers still owe us?',
  'What drinks are low in stock?',
  'Show me a chart of sales and cash for the last 7 days.',
  'Summarize this month’s sales and expenses.',
];

function MessageActions({ onCopy, onReply }) {
  return (
    <View style={s.messageActions}>
      <Pressable onPress={onCopy} style={s.messageAction}>
        <Ionicons name="copy-outline" size={14} color={colors.muted} />
        <Text style={s.messageActionText}>Copy</Text>
      </Pressable>
      <Pressable onPress={onReply} style={s.messageAction}>
        <Ionicons name="return-up-back-outline" size={14} color={colors.muted} />
        <Text style={s.messageActionText}>Reply</Text>
      </Pressable>
    </View>
  );
}

export default function ManuAI() {
  const [threads, reloadThreads, loadingThreads] = useLoad(getAIThreads);
  const [threadId, setThreadId] = useState('');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const listRef = useRef(null);
  const insets = useSafeAreaInsets();

  const currentThread = (threads || []).find((thread) => thread.id === threadId);

  useEffect(() => {
    let active = true;
    if (!threadId) {
      setMessages([]);
      setLoadingMessages(false);
      return () => { active = false; };
    }
    setLoadingMessages(true);
    getAIThread(threadId)
      .then((result) => {
        if (active) setMessages(result.messages);
      })
      .catch((error) => {
        if (active) Alert.alert('Cannot open saved chat', error.message || String(error));
      })
      .finally(() => {
        if (active) setLoadingMessages(false);
      });
    return () => { active = false; };
  }, [threadId]);

  useEffect(() => {
    if (!messages.length) return;
    const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
    return () => clearTimeout(timer);
  }, [messages, sending]);

  async function startNewChat() {
    try {
      const thread = await createAIThread();
      setThreadId(thread.id);
      setMessages([]);
      setReplyTo(null);
      setDraft('');
      setHistoryOpen(false);
      await reloadThreads();
    } catch (error) {
      Alert.alert('Cannot start a new chat', error.message || String(error));
    }
  }

  async function chooseThread(thread) {
    setThreadId(thread.id);
    setReplyTo(null);
    setHistoryOpen(false);
  }

  async function removeThread(thread) {
    Alert.alert('Delete saved chat?', `“${thread.title}” and its messages will be permanently deleted.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteAIThread(thread.id);
            if (threadId === thread.id) {
              setThreadId('');
              setMessages([]);
            }
            await reloadThreads();
          } catch (error) {
            Alert.alert('Cannot delete chat', error.message || String(error));
          }
        },
      },
    ]);
  }

  async function copyMessage(message) {
    try {
      await Clipboard.setStringAsync(message.content);
      Alert.alert('Copied', 'Message copied to clipboard.');
    } catch (error) {
      Alert.alert('Cannot copy message', error.message || String(error));
    }
  }

  async function send(text = draft) {
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    setSendError('');
    setDraft('');
    const temporaryId = `local-${uid()}`;
    const temporaryUserMessage = {
      id: temporaryId,
      role: 'user',
      content,
      replyTo: replyTo?.id || null,
      created_at: Date.now(),
    };
    setMessages((current) => [...current, temporaryUserMessage]);
    try {
      let activeThreadId = threadId;
      if (!activeThreadId) {
        const created = await createAIThread();
        activeThreadId = created.id;
        setThreadId(activeThreadId);
      }
      const result = await sendAIMessage(activeThreadId, { content, replyTo: replyTo?.id });
      setMessages((current) => [
        ...current.filter((message) => message.id !== temporaryId),
        result.userMessage,
        result.assistantMessage,
      ]);
      setThreadId(result.thread.id);
      setReplyTo(null);
      await reloadThreads();
    } catch (error) {
      setMessages((current) => current.filter((message) => message.id !== temporaryId));
      setDraft(content);
      setSendError(error.message || String(error));
    } finally {
      setSending(false);
    }
  }

  function renderMessage({ item }) {
    const mine = item.role === 'user';
    const repliedMessage = item.replyTo ? messages.find((message) => message.id === item.replyTo) : null;
    return (
      <View style={[s.messageRow, mine && { justifyContent: 'flex-end' }]}>
        {!mine ? <View style={s.aiAvatar}><Ionicons name="sparkles" size={17} color={colors.gold} /></View> : null}
        <View style={[s.messageColumn, mine && { alignItems: 'flex-end' }]}>
          <View style={[s.bubble, mine ? s.userBubble : s.assistantBubble]}>
            {repliedMessage ? (
              <View style={s.quotedMessage}>
                <Text numberOfLines={2} style={s.quoteText}>{repliedMessage.content}</Text>
              </View>
            ) : null}
            {mine
              ? <Text selectable style={[s.messageText, { color: '#fff' }]}>{item.content}</Text>
              : <AIMessageContent content={item.content} charts={item.charts || []} />}
            <Text style={[s.messageTime, mine && { color: 'rgba(255,255,255,0.65)' }]}>{fmtDateTime(item.created_at)}</Text>
          </View>
          {!mine && item.sources?.length ? (
            <Text style={s.sources}>Based on: {[...new Set(item.sources)].map((source) => SOURCE_LABELS[source] || source).join(' · ')}</Text>
          ) : null}
          <MessageActions onCopy={() => copyMessage(item)} onReply={() => setReplyTo(item)} />
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={screenStyle} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={0}>
      <View style={s.page}>
        <View style={s.chatToolbar}>
          <View style={{ flex: 1 }}>
            <Text style={s.chatTitle} numberOfLines={1}>{currentThread?.title || 'Your business assistant'}</Text>
            <Text style={s.chatSubtitle}>ManuAI · connected to your business data</Text>
          </View>
          <Pressable onPress={() => setHistoryOpen(true)} style={s.toolbarButton} accessibilityLabel="Open saved chats">
            <Ionicons name="time-outline" size={20} color={colors.forest} />
          </Pressable>
          <Pressable onPress={startNewChat} style={[s.toolbarButton, s.newChatButton]} accessibilityLabel="Start a new chat">
            <Ionicons name="add" size={21} color="#fff" />
          </Pressable>
        </View>

        {loadingMessages ? (
          <View style={s.centerState}><ActivityIndicator color={colors.forest} /><Text style={s.centerHint}>Opening your saved chat…</Text></View>
        ) : messages.length ? (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessage}
            contentContainerStyle={[s.messageList, { flexGrow: 1 }]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
            showsVerticalScrollIndicator={false}
          />
        ) : (
          <ScrollView contentContainerStyle={s.welcomeContent} keyboardShouldPersistTaps="handled">
            <View style={s.welcomeIcon}><Ionicons name="sparkles" size={30} color={colors.gold} /></View>
            <Text style={s.welcomeTitle}>Meet ManuAI</Text>
            <Text style={s.welcomeText}>
              Ask about sales, cash collected, customer debts, expenses, products, or stock movements. ManuAI can explain the numbers and offer practical advice based on your records.
            </Text>
            <View style={s.suggestionList}>
              {STARTERS.map((suggestion) => (
                <Pressable key={suggestion} onPress={() => send(suggestion)} style={({ pressed }) => [s.suggestion, pressed && { opacity: 0.7 }]}>
                  <Text style={s.suggestionText}>{suggestion}</Text>
                  <Ionicons name="arrow-up-outline" size={17} color={colors.forestMid} />
                </Pressable>
              ))}
            </View>
            {!threadId ? <Text style={s.savedHint}>Your conversations are saved automatically and can be reopened from chat history.</Text> : null}
          </ScrollView>
        )}

        {sending ? (
          <View style={s.typingRow}>
            <ActivityIndicator size="small" color={colors.forest} />
            <Text style={s.typingText}>ManuAI is checking your business records…</Text>
          </View>
        ) : null}

        {replyTo ? (
          <View style={s.replyPreview}>
            <View style={{ flex: 1 }}>
              <Text style={s.replyLabel}>Replying to {replyTo.role === 'assistant' ? 'ManuAI' : 'you'}</Text>
              <Text numberOfLines={1} style={s.replyText}>{replyTo.content}</Text>
            </View>
            <Pressable onPress={() => setReplyTo(null)} accessibilityLabel="Cancel reply">
              <Ionicons name="close-circle" size={22} color={colors.muted} />
            </Pressable>
          </View>
        ) : null}

        {sendError ? (
          <View style={s.sendError}>
            <Ionicons name="alert-circle-outline" size={17} color={colors.danger} />
            <Text style={s.sendErrorText}>{sendError}</Text>
          </View>
        ) : null}

        <View style={[s.composerArea, { paddingBottom: Math.max(insets.bottom, 8) }]}>
        <View style={s.composer}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Message ManuAI…"
            placeholderTextColor={colors.faint}
            multiline
            maxLength={4000}
            editable={!sending}
            onSubmitEditing={() => send()}
            blurOnSubmit={false}
            style={s.input}
          />
          <Pressable
            onPress={() => send()}
            disabled={!draft.trim() || sending}
            accessibilityRole="button"
            accessibilityLabel="Send message"
            style={[s.sendButton, (!draft.trim() || sending) && { opacity: 0.45 }]}
          >
            {sending ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="arrow-up" size={21} color="#fff" />}
          </Pressable>
        </View>
        <Text style={s.disclaimer}>ManuAI uses your business records to answer. Verify important decisions against the original records.</Text>
        </View>
      </View>

      <Modal visible={historyOpen} transparent animationType="slide" onRequestClose={() => setHistoryOpen(false)}>
        <View style={s.modalOverlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setHistoryOpen(false)} />
          <View style={s.historySheet}>
            <View style={s.historyHeader}>
              <View style={{ flex: 1 }}>
                <Text style={s.historyTitle}>Saved chats</Text>
                <Text style={s.chatSubtitle}>Your conversations stay on this account.</Text>
              </View>
              <Pressable onPress={() => setHistoryOpen(false)} hitSlop={10}><Ionicons name="close" size={23} color={colors.ink} /></Pressable>
            </View>
            <Btn icon="add" title="Start a new chat" onPress={startNewChat} style={{ marginBottom: 10 }} />
            <ScrollView keyboardShouldPersistTaps="handled">
              {loadingThreads && !threads ? <ActivityIndicator color={colors.forest} style={{ margin: 20 }} /> : null}
              {(threads || []).map((thread) => (
                <View key={thread.id} style={[s.threadRow, thread.id === threadId && s.threadSelected]}>
                  <Pressable onPress={() => chooseThread(thread)} style={{ flex: 1, paddingVertical: 11, paddingLeft: 12 }}>
                    <Text style={s.threadTitle} numberOfLines={1}>{thread.title || 'New chat'}</Text>
                    <Text style={s.threadPreview} numberOfLines={2}>{thread.preview || 'No messages yet'}</Text>
                    <Text style={s.threadDate}>{fmtDateTime(thread.updated_at)}</Text>
                  </Pressable>
                  <Pressable onPress={() => removeThread(thread)} style={s.deleteThread} accessibilityLabel={`Delete ${thread.title}`}>
                    <Ionicons name="trash-outline" size={17} color={colors.danger} />
                  </Pressable>
                </View>
              ))}
              {(!threads || threads.length === 0) && !loadingThreads ? <Empty icon="chatbubbles-outline" title="No saved chats yet" hint="Start a conversation and it will appear here." /> : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.cream },
  chatToolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 15, paddingVertical: 12, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: colors.line },
  chatTitle: { color: colors.ink, fontWeight: '800', fontSize: 15 },
  chatSubtitle: { color: colors.muted, fontSize: 11, marginTop: 3 },
  toolbarButton: { width: 40, height: 40, borderRadius: 13, backgroundColor: colors.forestTint, alignItems: 'center', justifyContent: 'center' },
  newChatButton: { backgroundColor: colors.forest },
  messageList: { paddingHorizontal: 14, paddingTop: 16, paddingBottom: 14 },
  messageRow: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 15 },
  aiAvatar: { width: 31, height: 31, borderRadius: 12, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center', marginRight: 7 },
  messageColumn: { maxWidth: '87%', alignItems: 'flex-start' },
  bubble: { borderRadius: 18, paddingHorizontal: 14, paddingTop: 11, paddingBottom: 8 },
  assistantBubble: { backgroundColor: '#fff', borderBottomLeftRadius: 5, ...shadow },
  userBubble: { backgroundColor: colors.forest, borderBottomRightRadius: 5 },
  messageText: { color: colors.ink, fontSize: 15, lineHeight: 22 },
  messageTime: { color: colors.faint, fontSize: 10, textAlign: 'right', marginTop: 6 },
  quotedMessage: { borderLeftWidth: 3, borderLeftColor: colors.gold, paddingLeft: 8, marginBottom: 8, backgroundColor: colors.cream, paddingVertical: 5, paddingRight: 7, borderRadius: 5 },
  quoteText: { color: colors.muted, fontSize: 12 },
  messageActions: { flexDirection: 'row', gap: 14, paddingHorizontal: 5, paddingTop: 5 },
  messageAction: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 3 },
  messageActionText: { color: colors.muted, fontSize: 11, fontWeight: '600' },
  sources: { color: colors.forestMid, fontSize: 10, marginTop: 5, marginLeft: 4 },
  welcomeContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 22, paddingVertical: 24 },
  welcomeIcon: { width: 66, height: 66, borderRadius: 23, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center', alignSelf: 'center', marginBottom: 15 },
  welcomeTitle: { color: colors.ink, fontSize: 26, fontWeight: '900', textAlign: 'center' },
  welcomeText: { color: colors.muted, fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 8, marginBottom: 22 },
  suggestionList: { gap: 8 },
  suggestion: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 13, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff' },
  suggestionText: { flex: 1, color: colors.ink, fontSize: 13, fontWeight: '600' },
  savedHint: { color: colors.faint, fontSize: 11, textAlign: 'center', marginTop: 18 },
  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centerHint: { color: colors.muted, marginTop: 10, fontSize: 13 },
  typingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 6 },
  typingText: { color: colors.muted, fontSize: 12 },
  replyPreview: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 13, marginBottom: 6, padding: 10, borderLeftWidth: 3, borderLeftColor: colors.gold, backgroundColor: '#fff', borderRadius: 10 },
  replyLabel: { color: colors.forest, fontSize: 11, fontWeight: '800' },
  replyText: { color: colors.muted, fontSize: 12, marginTop: 2 },
  composerArea: { paddingTop: 4, paddingHorizontal: 10, backgroundColor: colors.cream },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 9, padding: 8, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: colors.line, ...shadow },
  input: { flex: 1, maxHeight: 120, minHeight: 40, paddingHorizontal: 9, paddingVertical: 9, color: colors.ink, fontSize: 15, lineHeight: 20 },
  sendButton: { width: 40, height: 40, borderRadius: 15, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center' },
  disclaimer: { color: colors.faint, fontSize: 10, textAlign: 'center', paddingHorizontal: 16, paddingTop: 6, paddingBottom: Platform.OS === 'ios' ? 5 : 9 },
  sendError: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginHorizontal: 13, marginTop: 5, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: colors.dangerTint },
  sendErrorText: { flex: 1, color: colors.danger, fontSize: 11, lineHeight: 16 },
  modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(10,20,14,0.45)' },
  historySheet: { maxHeight: '85%', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 25, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.cream },
  historyHeader: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, marginBottom: 8 },
  historyTitle: { color: colors.ink, fontSize: 20, fontWeight: '900' },
  threadRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 7, borderRadius: 13, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line },
  threadSelected: { borderColor: colors.gold, backgroundColor: colors.goldTint },
  threadTitle: { color: colors.ink, fontWeight: '800', fontSize: 14 },
  threadPreview: { color: colors.muted, fontSize: 12, marginTop: 4 },
  threadDate: { color: colors.faint, fontSize: 10, marginTop: 5 },
  deleteThread: { padding: 13 },
});
