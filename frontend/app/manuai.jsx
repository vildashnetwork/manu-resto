// import React, { useEffect, useRef, useState } from 'react';
// import {
//   ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Modal, Platform,
//   Pressable, ScrollView, StyleSheet, Text, TextInput, View,
// } from 'react-native';
// import { Ionicons } from '@expo/vector-icons';
// import * as Clipboard from 'expo-clipboard';
// import { useSafeAreaInsets } from 'react-native-safe-area-context';
// import {
//   Btn, Empty, useLoad, screenStyle,
// } from '../src/components/ui';
// import AIMessageContent from '../src/components/AIMessageContent';
// import {
//   createAIThread, deleteAIThread, getAIThread, getAIThreads, sendAIMessage,
// } from '../src/api/repo';
// import { fmtDateTime, uid } from '../src/utils';
// import { colors, radius, shadow } from '../src/theme';

// const SOURCE_LABELS = {
//   get_business_summary: 'Business totals',
//   search_customers: 'Customer search',
//   get_customer_history: 'Customer history',
//   search_products: 'Product and stock lookup',
//   get_sales: 'Sales records',
//   get_expenses: 'Expense records',
//   get_stock_movements: 'Stock movements',
//   get_business_trend: 'Business trend',
//   get_recent_email_notifications: 'Email notifications',
// };

// const STARTERS = [
//   'How much cash did we collect today?',
//   'Which customers still owe us?',
//   'What drinks are low in stock?',
//   'Show me a chart of sales and cash for the last 7 days.',
//   'Summarize this month’s sales and expenses.',
// ];

// function MessageActions({ onCopy, onReply }) {
//   return (
//     <View style={s.messageActions}>
//       <Pressable onPress={onCopy} style={s.messageAction}>
//         <Ionicons name="copy-outline" size={14} color={colors.muted} />
//         <Text style={s.messageActionText}>Copy</Text>
//       </Pressable>
//       <Pressable onPress={onReply} style={s.messageAction}>
//         <Ionicons name="return-up-back-outline" size={14} color={colors.muted} />
//         <Text style={s.messageActionText}>Reply</Text>
//       </Pressable>
//     </View>
//   );
// }

// export default function ManuAI() {
//   const [threads, reloadThreads, loadingThreads] = useLoad(getAIThreads);
//   const [threadId, setThreadId] = useState('');
//   const [messages, setMessages] = useState([]);
//   const [draft, setDraft] = useState('');
//   const [replyTo, setReplyTo] = useState(null);
//   const [historyOpen, setHistoryOpen] = useState(false);
//   const [loadingMessages, setLoadingMessages] = useState(false);
//   const [sending, setSending] = useState(false);
//   const [sendError, setSendError] = useState('');
//   const listRef = useRef(null);
//   const insets = useSafeAreaInsets();

//   const currentThread = (threads || []).find((thread) => thread.id === threadId);

//   useEffect(() => {
//     let active = true;
//     if (!threadId) {
//       setMessages([]);
//       setLoadingMessages(false);
//       return () => { active = false; };
//     }
//     setLoadingMessages(true);
//     getAIThread(threadId)
//       .then((result) => {
//         if (active) setMessages(result.messages);
//       })
//       .catch((error) => {
//         if (active) Alert.alert('Cannot open saved chat', error.message || String(error));
//       })
//       .finally(() => {
//         if (active) setLoadingMessages(false);
//       });
//     return () => { active = false; };
//   }, [threadId]);

//   useEffect(() => {
//     if (!messages.length) return;
//     const timer = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
//     return () => clearTimeout(timer);
//   }, [messages, sending]);

//   async function startNewChat() {
//     try {
//       const thread = await createAIThread();
//       setThreadId(thread.id);
//       setMessages([]);
//       setReplyTo(null);
//       setDraft('');
//       setHistoryOpen(false);
//       await reloadThreads();
//     } catch (error) {
//       Alert.alert('Cannot start a new chat', error.message || String(error));
//     }
//   }

//   async function chooseThread(thread) {
//     setThreadId(thread.id);
//     setReplyTo(null);
//     setHistoryOpen(false);
//   }

//   async function removeThread(thread) {
//     Alert.alert('Delete saved chat?', `“${thread.title}” and its messages will be permanently deleted.`, [
//       { text: 'Cancel', style: 'cancel' },
//       {
//         text: 'Delete',
//         style: 'destructive',
//         onPress: async () => {
//           try {
//             await deleteAIThread(thread.id);
//             if (threadId === thread.id) {
//               setThreadId('');
//               setMessages([]);
//             }
//             await reloadThreads();
//           } catch (error) {
//             Alert.alert('Cannot delete chat', error.message || String(error));
//           }
//         },
//       },
//     ]);
//   }

//   async function copyMessage(message) {
//     try {
//       await Clipboard.setStringAsync(message.content);
//       Alert.alert('Copied', 'Message copied to clipboard.');
//     } catch (error) {
//       Alert.alert('Cannot copy message', error.message || String(error));
//     }
//   }

//   async function send(text = draft) {
//     const content = text.trim();
//     if (!content || sending) return;
//     setSending(true);
//     setSendError('');
//     setDraft('');
//     const temporaryId = `local-${uid()}`;
//     const temporaryUserMessage = {
//       id: temporaryId,
//       role: 'user',
//       content,
//       replyTo: replyTo?.id || null,
//       created_at: Date.now(),
//     };
//     setMessages((current) => [...current, temporaryUserMessage]);
//     try {
//       let activeThreadId = threadId;
//       if (!activeThreadId) {
//         const created = await createAIThread();
//         activeThreadId = created.id;
//         setThreadId(activeThreadId);
//       }
//       const result = await sendAIMessage(activeThreadId, { content, replyTo: replyTo?.id });
//       setMessages((current) => [
//         ...current.filter((message) => message.id !== temporaryId),
//         result.userMessage,
//         result.assistantMessage,
//       ]);
//       setThreadId(result.thread.id);
//       setReplyTo(null);
//       await reloadThreads();
//     } catch (error) {
//       setMessages((current) => current.filter((message) => message.id !== temporaryId));
//       setDraft(content);
//       setSendError(error.message || String(error));
//     } finally {
//       setSending(false);
//     }
//   }

//   function renderMessage({ item }) {
//     const mine = item.role === 'user';
//     const repliedMessage = item.replyTo ? messages.find((message) => message.id === item.replyTo) : null;
//     return (
//       <View style={[s.messageRow, mine && { justifyContent: 'flex-end' }]}>
//         {!mine ? <View style={s.aiAvatar}><Ionicons name="sparkles" size={17} color={colors.gold} /></View> : null}
//         <View style={[s.messageColumn, mine && { alignItems: 'flex-end' }]}>
//           <View style={[s.bubble, mine ? s.userBubble : s.assistantBubble]}>
//             {repliedMessage ? (
//               <View style={s.quotedMessage}>
//                 <Text numberOfLines={2} style={s.quoteText}>{repliedMessage.content}</Text>
//               </View>
//             ) : null}
//             {mine
//               ? <Text selectable style={[s.messageText, { color: '#fff' }]}>{item.content}</Text>
//               : <AIMessageContent content={item.content} charts={item.charts || []} />}
//             <Text style={[s.messageTime, mine && { color: 'rgba(255,255,255,0.65)' }]}>{fmtDateTime(item.created_at)}</Text>
//           </View>
//           {!mine && item.sources?.length ? (
//             <Text style={s.sources}>Based on: {[...new Set(item.sources)].map((source) => SOURCE_LABELS[source] || source).join(' · ')}</Text>
//           ) : null}
//           <MessageActions onCopy={() => copyMessage(item)} onReply={() => setReplyTo(item)} />
//         </View>
//       </View>
//     );
//   }

//   return (
//     <KeyboardAvoidingView style={screenStyle} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={0}>
//       <View style={s.page}>
//         <View style={s.chatToolbar}>
//           <View style={{ flex: 1 }}>
//             <Text style={s.chatTitle} numberOfLines={1}>{currentThread?.title || 'Your business assistant'}</Text>
//             <Text style={s.chatSubtitle}>ManuAI · connected to your business data</Text>
//           </View>
//           <Pressable onPress={() => setHistoryOpen(true)} style={s.toolbarButton} accessibilityLabel="Open saved chats">
//             <Ionicons name="time-outline" size={20} color={colors.forest} />
//           </Pressable>
//           <Pressable onPress={startNewChat} style={[s.toolbarButton, s.newChatButton]} accessibilityLabel="Start a new chat">
//             <Ionicons name="add" size={21} color="#fff" />
//           </Pressable>
//         </View>

//         {loadingMessages ? (
//           <View style={s.centerState}><ActivityIndicator color={colors.forest} /><Text style={s.centerHint}>Opening your saved chat…</Text></View>
//         ) : messages.length ? (
//           <FlatList
//             ref={listRef}
//             data={messages}
//             keyExtractor={(item) => item.id}
//             renderItem={renderMessage}
//             contentContainerStyle={[s.messageList, { flexGrow: 1 }]}
//             keyboardShouldPersistTaps="handled"
//             keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
//             onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: true })}
//             showsVerticalScrollIndicator={false}
//           />
//         ) : (
//           <ScrollView contentContainerStyle={s.welcomeContent} keyboardShouldPersistTaps="handled">
//             <View style={s.welcomeIcon}><Ionicons name="sparkles" size={30} color={colors.gold} /></View>
//             <Text style={s.welcomeTitle}>Meet ManuAI</Text>
//             <Text style={s.welcomeText}>
//               Ask about sales, cash collected, customer debts, expenses, products, or stock movements. ManuAI can explain the numbers and offer practical advice based on your records.
//             </Text>
//             <View style={s.suggestionList}>
//               {STARTERS.map((suggestion) => (
//                 <Pressable key={suggestion} onPress={() => send(suggestion)} style={({ pressed }) => [s.suggestion, pressed && { opacity: 0.7 }]}>
//                   <Text style={s.suggestionText}>{suggestion}</Text>
//                   <Ionicons name="arrow-up-outline" size={17} color={colors.forestMid} />
//                 </Pressable>
//               ))}
//             </View>
//             {!threadId ? <Text style={s.savedHint}>Your conversations are saved automatically and can be reopened from chat history.</Text> : null}
//           </ScrollView>
//         )}

//         {sending ? (
//           <View style={s.typingRow}>
//             <ActivityIndicator size="small" color={colors.forest} />
//             <Text style={s.typingText}>ManuAI is checking your business records…</Text>
//           </View>
//         ) : null}

//         {replyTo ? (
//           <View style={s.replyPreview}>
//             <View style={{ flex: 1 }}>
//               <Text style={s.replyLabel}>Replying to {replyTo.role === 'assistant' ? 'ManuAI' : 'you'}</Text>
//               <Text numberOfLines={1} style={s.replyText}>{replyTo.content}</Text>
//             </View>
//             <Pressable onPress={() => setReplyTo(null)} accessibilityLabel="Cancel reply">
//               <Ionicons name="close-circle" size={22} color={colors.muted} />
//             </Pressable>
//           </View>
//         ) : null}

//         {sendError ? (
//           <View style={s.sendError}>
//             <Ionicons name="alert-circle-outline" size={17} color={colors.danger} />
//             <Text style={s.sendErrorText}>{sendError}</Text>
//           </View>
//         ) : null}

//         <View style={[s.composerArea, { paddingBottom: Math.max(insets.bottom, 8) }]}>
//         <View style={s.composer}>
//           <TextInput
//             value={draft}
//             onChangeText={setDraft}
//             placeholder="Message ManuAI…"
//             placeholderTextColor={colors.faint}
//             multiline
//             maxLength={4000}
//             editable={!sending}
//             onSubmitEditing={() => send()}
//             blurOnSubmit={false}
//             style={s.input}
//           />
//           <Pressable
//             onPress={() => send()}
//             disabled={!draft.trim() || sending}
//             accessibilityRole="button"
//             accessibilityLabel="Send message"
//             style={[s.sendButton, (!draft.trim() || sending) && { opacity: 0.45 }]}
//           >
//             {sending ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="arrow-up" size={21} color="#fff" />}
//           </Pressable>
//         </View>
//         <Text style={s.disclaimer}>ManuAI uses your business records to answer. Verify important decisions against the original records.</Text>
//         </View>
//       </View>

//       <Modal visible={historyOpen} transparent animationType="slide" onRequestClose={() => setHistoryOpen(false)}>
//         <View style={s.modalOverlay}>
//           <Pressable style={StyleSheet.absoluteFill} onPress={() => setHistoryOpen(false)} />
//           <View style={s.historySheet}>
//             <View style={s.historyHeader}>
//               <View style={{ flex: 1 }}>
//                 <Text style={s.historyTitle}>Saved chats</Text>
//                 <Text style={s.chatSubtitle}>Your conversations stay on this account.</Text>
//               </View>
//               <Pressable onPress={() => setHistoryOpen(false)} hitSlop={10}><Ionicons name="close" size={23} color={colors.ink} /></Pressable>
//             </View>
//             <Btn icon="add" title="Start a new chat" onPress={startNewChat} style={{ marginBottom: 10 }} />
//             <ScrollView keyboardShouldPersistTaps="handled">
//               {loadingThreads && !threads ? <ActivityIndicator color={colors.forest} style={{ margin: 20 }} /> : null}
//               {(threads || []).map((thread) => (
//                 <View key={thread.id} style={[s.threadRow, thread.id === threadId && s.threadSelected]}>
//                   <Pressable onPress={() => chooseThread(thread)} style={{ flex: 1, paddingVertical: 11, paddingLeft: 12 }}>
//                     <Text style={s.threadTitle} numberOfLines={1}>{thread.title || 'New chat'}</Text>
//                     <Text style={s.threadPreview} numberOfLines={2}>{thread.preview || 'No messages yet'}</Text>
//                     <Text style={s.threadDate}>{fmtDateTime(thread.updated_at)}</Text>
//                   </Pressable>
//                   <Pressable onPress={() => removeThread(thread)} style={s.deleteThread} accessibilityLabel={`Delete ${thread.title}`}>
//                     <Ionicons name="trash-outline" size={17} color={colors.danger} />
//                   </Pressable>
//                 </View>
//               ))}
//               {(!threads || threads.length === 0) && !loadingThreads ? <Empty icon="chatbubbles-outline" title="No saved chats yet" hint="Start a conversation and it will appear here." /> : null}
//             </ScrollView>
//           </View>
//         </View>
//       </Modal>
//     </KeyboardAvoidingView>
//   );
// }

// const s = StyleSheet.create({
//   page: { flex: 1, backgroundColor: colors.cream },
//   chatToolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 15, paddingVertical: 12, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: colors.line },
//   chatTitle: { color: colors.ink, fontWeight: '800', fontSize: 15 },
//   chatSubtitle: { color: colors.muted, fontSize: 11, marginTop: 3 },
//   toolbarButton: { width: 40, height: 40, borderRadius: 13, backgroundColor: colors.forestTint, alignItems: 'center', justifyContent: 'center' },
//   newChatButton: { backgroundColor: colors.forest },
//   messageList: { paddingHorizontal: 14, paddingTop: 16, paddingBottom: 14 },
//   messageRow: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 15 },
//   aiAvatar: { width: 31, height: 31, borderRadius: 12, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center', marginRight: 7 },
//   messageColumn: { maxWidth: '87%', alignItems: 'flex-start' },
//   bubble: { borderRadius: 18, paddingHorizontal: 14, paddingTop: 11, paddingBottom: 8 },
//   assistantBubble: { backgroundColor: '#fff', borderBottomLeftRadius: 5, ...shadow },
//   userBubble: { backgroundColor: colors.forest, borderBottomRightRadius: 5 },
//   messageText: { color: colors.ink, fontSize: 15, lineHeight: 22 },
//   messageTime: { color: colors.faint, fontSize: 10, textAlign: 'right', marginTop: 6 },
//   quotedMessage: { borderLeftWidth: 3, borderLeftColor: colors.gold, paddingLeft: 8, marginBottom: 8, backgroundColor: colors.cream, paddingVertical: 5, paddingRight: 7, borderRadius: 5 },
//   quoteText: { color: colors.muted, fontSize: 12 },
//   messageActions: { flexDirection: 'row', gap: 14, paddingHorizontal: 5, paddingTop: 5 },
//   messageAction: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 3 },
//   messageActionText: { color: colors.muted, fontSize: 11, fontWeight: '600' },
//   sources: { color: colors.forestMid, fontSize: 10, marginTop: 5, marginLeft: 4 },
//   welcomeContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 22, paddingVertical: 24 },
//   welcomeIcon: { width: 66, height: 66, borderRadius: 23, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center', alignSelf: 'center', marginBottom: 15 },
//   welcomeTitle: { color: colors.ink, fontSize: 26, fontWeight: '900', textAlign: 'center' },
//   welcomeText: { color: colors.muted, fontSize: 14, lineHeight: 21, textAlign: 'center', marginTop: 8, marginBottom: 22 },
//   suggestionList: { gap: 8 },
//   suggestion: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 13, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: '#fff' },
//   suggestionText: { flex: 1, color: colors.ink, fontSize: 13, fontWeight: '600' },
//   savedHint: { color: colors.faint, fontSize: 11, textAlign: 'center', marginTop: 18 },
//   centerState: { flex: 1, alignItems: 'center', justifyContent: 'center' },
//   centerHint: { color: colors.muted, marginTop: 10, fontSize: 13 },
//   typingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 6 },
//   typingText: { color: colors.muted, fontSize: 12 },
//   replyPreview: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 13, marginBottom: 6, padding: 10, borderLeftWidth: 3, borderLeftColor: colors.gold, backgroundColor: '#fff', borderRadius: 10 },
//   replyLabel: { color: colors.forest, fontSize: 11, fontWeight: '800' },
//   replyText: { color: colors.muted, fontSize: 12, marginTop: 2 },
//   composerArea: { paddingTop: 4, paddingHorizontal: 10, backgroundColor: colors.cream },
//   composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 9, padding: 8, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: colors.line, ...shadow },
//   input: { flex: 1, maxHeight: 120, minHeight: 40, paddingHorizontal: 9, paddingVertical: 9, color: colors.ink, fontSize: 15, lineHeight: 20 },
//   sendButton: { width: 40, height: 40, borderRadius: 15, backgroundColor: colors.forest, alignItems: 'center', justifyContent: 'center' },
//   disclaimer: { color: colors.faint, fontSize: 10, textAlign: 'center', paddingHorizontal: 16, paddingTop: 6, paddingBottom: Platform.OS === 'ios' ? 5 : 9 },
//   sendError: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginHorizontal: 13, marginTop: 5, paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, backgroundColor: colors.dangerTint },
//   sendErrorText: { flex: 1, color: colors.danger, fontSize: 11, lineHeight: 16 },
//   modalOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(10,20,14,0.45)' },
//   historySheet: { maxHeight: '85%', paddingHorizontal: 18, paddingTop: 10, paddingBottom: 25, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: colors.cream },
//   historyHeader: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, marginBottom: 8 },
//   historyTitle: { color: colors.ink, fontSize: 20, fontWeight: '900' },
//   threadRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 7, borderRadius: 13, backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line },
//   threadSelected: { borderColor: colors.gold, backgroundColor: colors.goldTint },
//   threadTitle: { color: colors.ink, fontWeight: '800', fontSize: 14 },
//   threadPreview: { color: colors.muted, fontSize: 12, marginTop: 4 },
//   threadDate: { color: colors.faint, fontSize: 10, marginTop: 5 },
//   deleteThread: { padding: 13 },
// });















import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Dimensions, FlatList, Keyboard, Modal, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Empty, useLoad } from '../src/components/ui';
import AIMessageContent from '../src/components/AIMessageContent';
import {
  createAIThread, deleteAIThread, getAIProviders, getAIThread, getAIThreads, sendAIMessage,
} from '../src/api/repo';
import { fmtDateTime, uid } from '../src/utils';
import { colors } from '../src/theme';

// ChatGPT-style palette (kept local so the screen looks right regardless of app theme)
const C = {
  bg: '#FFFFFF',
  ink: colors.ink,
  muted: colors.muted,
  faint: colors.faint,
  surface: colors.forestTint,   // light green tint for composer, hover, selected rows
  line: colors.line,
  accent: colors.forest,        // dark green: user bubble, send button, icons
  accentMid: colors.forestMid,
  danger: colors.danger,
  dangerTint: colors.dangerTint,
};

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
  { icon: 'cash-outline', text: 'How much cash did we collect today?' },
  { icon: 'people-outline', text: 'Which customers still owe us?' },
  { icon: 'beer-outline', text: 'What drinks are low in stock?' },
  { icon: 'bar-chart-outline', text: 'Show me a chart of sales and cash for the last 7 days.' },
  { icon: 'receipt-outline', text: 'Summarize this month’s sales and expenses.' },
];

const PROVIDER_NAMES = {
  openrouter: 'OpenRouter',
  groq: 'Groq',
  google: 'Google AI',
};

/**
 * Keyboard handling that works on iOS, Android "resize" and Android edge-to-edge.
 * Returns the extra bottom padding the screen must add so the composer sits
 * directly above the keyboard. If the OS already resized the window, it returns 0.
 */
function useKeyboardInset(rootRef) {
  const [inset, setInset] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    let timer;

    // How far the keyboard overlaps the bottom of the screen root, measured in window
    // coordinates. Works with headers, tab bars, edge-to-edge and OS-resized windows.
    const applyOverlap = (e) => {
      const kbTop = e.endCoordinates?.screenY
        ?? (Dimensions.get('window').height - (e.endCoordinates?.height || 0));
      rootRef.current?.measureInWindow((x, y, w, h) => {
        const overlap = Math.max(0, Math.round(y + h - kbTop));
        setInset(overlap);
      });
    };

    const show = Keyboard.addListener(showEvt, (e) => {
      setOpen(true);
      clearTimeout(timer);
      if (Platform.OS === 'ios') applyOverlap(e);
      else timer = setTimeout(() => applyOverlap(e), 150); // let Android finish any resize first
    });
    const hide = Keyboard.addListener(hideEvt, () => {
      clearTimeout(timer);
      setOpen(false);
      setInset(0);
    });
    return () => { clearTimeout(timer); show.remove(); hide.remove(); };
  }, [rootRef]);

  return { inset, open };
}

function ActionIcon({ name, label, onPress }) {
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityLabel={label} style={({ pressed }) => [s.actionIcon, pressed && { backgroundColor: C.surface }]}>
      <Ionicons name={name} size={17} color={C.muted} />
    </Pressable>
  );
}

export default function ManuAI() {
  const [threads, reloadThreads, loadingThreads] = useLoad(getAIThreads);
  const [providers, setProviders] = useState([]);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [providersError, setProvidersError] = useState('');
  const [selectedProvider, setSelectedProvider] = useState('openrouter');
  const [threadId, setThreadId] = useState('');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const rootRef = useRef(null);
  const insets = useSafeAreaInsets();
  const { inset: kbInset, open: kbOpen } = useKeyboardInset(rootRef);

  const currentThread = (threads || []).find((thread) => thread.id === threadId);
  const canSend = !!draft.trim() && !sending;
  const currentProvider = providers.find((provider) => provider.id === selectedProvider);

  useEffect(() => {
    let active = true;
    getAIProviders()
      .then((availableProviders) => {
        if (!active) return;
        setProviders(availableProviders);
        setProvidersError('');
        setSelectedProvider((current) => availableProviders.some((provider) => provider.id === current && provider.configured)
          ? current
          : (availableProviders.find((provider) => provider.configured)?.id || availableProviders[0]?.id || 'openrouter'));
      })
      .catch((error) => {
        if (active) setProvidersError(error.message || String(error));
      })
      .finally(() => {
        if (active) setProvidersLoading(false);
      });
    return () => { active = false; };
  }, []);

  const scrollToEnd = useCallback((animated = true) => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated }));
  }, []);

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
        if (!active) return;
        setMessages(result.messages);
        setSelectedProvider(result.thread.provider || 'openrouter');
      })
      .catch((error) => { if (active) Alert.alert('Cannot open saved chat', error.message || String(error)); })
      .finally(() => { if (active) setLoadingMessages(false); });
    return () => { active = false; };
  }, [threadId]);

  useEffect(() => {
    if (!messages.length) return;
    const timer = setTimeout(() => scrollToEnd(true), 80);
    return () => clearTimeout(timer);
  }, [messages, sending, kbInset, scrollToEnd]);

  async function startNewChat() {
    try {
      Keyboard.dismiss();
      const thread = await createAIThread(selectedProvider);
      setThreadId(thread.id);
      setMessages([]);
      setReplyTo(null);
      setDraft('');
      setSendError('');
      setHistoryOpen(false);
      await reloadThreads();
    } catch (error) {
      Alert.alert('Cannot start a new chat', error.message || String(error));
    }
  }

  function chooseThread(thread) {
    setThreadId(thread.id);
    setSelectedProvider(thread.provider || 'openrouter');
    setReplyTo(null);
    setSendError('');
    setHistoryOpen(false);
  }

  function removeThread(thread) {
    Alert.alert('Delete saved chat?', `“${thread.title}” and its messages will be permanently deleted.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteAIThread(thread.id);
            if (threadId === thread.id) { setThreadId(''); setMessages([]); }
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
    const content = (typeof text === 'string' ? text : draft).trim();
    if (!content || sending) return;
    setSending(true);
    setSendError('');
    setDraft('');
    const temporaryId = `local-${uid()}`;
    const temporaryUserMessage = {
      id: temporaryId, role: 'user', content,
      replyTo: replyTo?.id || null, created_at: Date.now(),
    };
    setMessages((current) => [...current, temporaryUserMessage]);
    try {
      let activeThreadId = threadId;
      if (!activeThreadId) {
        const created = await createAIThread(selectedProvider);
        activeThreadId = created.id;
        setThreadId(activeThreadId);
      }
      const result = await sendAIMessage(activeThreadId, { content, replyTo: replyTo?.id, provider: selectedProvider });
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

    if (mine) {
      return (
        <View style={s.userRow}>
          <View style={s.userBubble}>
            {repliedMessage ? (
              <View style={s.quotedMessage}>
                <Text numberOfLines={2} style={s.quoteText}>{repliedMessage.content}</Text>
              </View>
            ) : null}
            <Text selectable style={s.userText}>{item.content}</Text>
          </View>
          <View style={s.userActions}>
            <ActionIcon name="copy-outline" label="Copy message" onPress={() => copyMessage(item)} />
          </View>
        </View>
      );
    }

    return (
      <View style={s.assistantRow}>
        {repliedMessage ? (
          <View style={[s.quotedMessage, { marginBottom: 8 }]}>
            <Text numberOfLines={2} style={s.quoteText}>{repliedMessage.content}</Text>
          </View>
        ) : null}
        <AIMessageContent content={item.content} charts={item.charts || []} />
        {item.sources?.length ? (
          <Text style={s.sources}>
            Based on: {[...new Set(item.sources)].map((source) => SOURCE_LABELS[source] || source).join(' · ')}
          </Text>
        ) : null}
        <View style={s.assistantActions}>
          <ActionIcon name="copy-outline" label="Copy message" onPress={() => copyMessage(item)} />
          <ActionIcon name="return-up-back-outline" label="Reply to message" onPress={() => { setReplyTo(item); inputRef.current?.focus(); }} />
          <Text style={s.providerByline}>{PROVIDER_NAMES[item.provider] || item.provider || 'ManuAI'}</Text>
          <Text style={s.messageTime}>{fmtDateTime(item.created_at)}</Text>
        </View>
      </View>
    );
  }

  const bottomPad = kbInset > 0 ? kbInset : 0;
  const composerBottom = kbOpen ? 8 : Math.max(insets.bottom, 10);

  return (
    <View ref={rootRef} collapsable={false} style={s.root}>
      <View style={[s.page, { paddingBottom: bottomPad }]}>
        {/* Header */}
        <View style={s.header}>
          <Pressable onPress={() => { Keyboard.dismiss(); setHistoryOpen(true); }} style={s.headerBtn} accessibilityLabel="Open saved chats" hitSlop={6}>
            <Ionicons name="menu-outline" size={26} color={C.ink} />
          </Pressable>
          <View style={s.headerCenter}>
            <Text style={s.headerTitle} numberOfLines={1}>{currentThread?.title || 'ManuAI'}</Text>
          </View>
          <Pressable onPress={startNewChat} style={s.headerBtn} accessibilityLabel="Start a new chat" hitSlop={6}>
            <Ionicons name="create-outline" size={23} color={C.ink} />
          </Pressable>
        </View>

        {/* Body */}
        <View style={{ flex: 1 }}>
          {loadingMessages ? (
            <View style={s.centerState}>
              <ActivityIndicator color={C.ink} />
              <Text style={s.centerHint}>Opening your saved chat…</Text>
            </View>
          ) : messages.length ? (
            <FlatList
              ref={listRef}
              data={messages}
              keyExtractor={(item) => item.id}
              renderItem={renderMessage}
              contentContainerStyle={s.messageList}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              onContentSizeChange={() => scrollToEnd(true)}
              showsVerticalScrollIndicator={false}
              ListFooterComponent={sending ? (
                <View style={s.typingRow}>
                  <ActivityIndicator size="small" color={C.ink} />
                  <Text style={s.typingText}>Checking your business records…</Text>
                </View>
              ) : null}
            />
          ) : (
            <ScrollView
              contentContainerStyle={s.welcomeContent}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              showsVerticalScrollIndicator={false}
            >
              {!kbOpen ? (
                <View style={s.welcomeIcon}><Ionicons name="sparkles" size={26} color="#fff" /></View>
              ) : null}
              <Text style={s.welcomeTitle}>What can I help with?</Text>
              {!kbOpen ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={s.chipRow}
                  keyboardShouldPersistTaps="handled"
                >
                  {STARTERS.map((item) => (
                    <Pressable key={item.text} onPress={() => send(item.text)} style={({ pressed }) => [s.chip, pressed && { backgroundColor: C.surface }]}>
                      <Ionicons name={item.icon} size={18} color={C.muted} />
                      <Text style={s.chipText} numberOfLines={3}>{item.text}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}
            </ScrollView>
          )}
        </View>

        {/* Reply preview */}
        {replyTo ? (
          <View style={s.replyPreview}>
            <Ionicons name="return-up-back-outline" size={16} color={C.muted} />
            <View style={{ flex: 1 }}>
              <Text style={s.replyLabel}>Replying to {replyTo.role === 'assistant' ? 'ManuAI' : 'yourself'}</Text>
              <Text numberOfLines={1} style={s.replyText}>{replyTo.content}</Text>
            </View>
            <Pressable onPress={() => setReplyTo(null)} accessibilityLabel="Cancel reply" hitSlop={8}>
              <Ionicons name="close" size={20} color={C.muted} />
            </Pressable>
          </View>
        ) : null}

        {sendError ? (
          <View style={s.sendError}>
            <Ionicons name="alert-circle-outline" size={17} color={C.danger} />
            <Text style={s.sendErrorText}>{sendError}</Text>
          </View>
        ) : null}

        {/* Composer */}
        <View style={[s.composerArea, { paddingBottom: composerBottom }]}>
          <View style={s.composer}>
            <TextInput
              ref={inputRef}
              value={draft}
              onChangeText={setDraft}
              placeholder="Message ManuAI"
              placeholderTextColor={C.faint}
              multiline
              maxLength={4000}
              editable={!sending}
              onFocus={() => scrollToEnd(true)}
              underlineColorAndroid="transparent"
              style={s.input}
            />
            <Pressable
              onPress={() => send()}
              disabled={!canSend}
              accessibilityRole="button"
              accessibilityLabel="Send message"
              style={[s.sendButton, !canSend && s.sendButtonOff]}
            >
              {sending
                ? <ActivityIndicator size="small" color="#fff" />
                : <Ionicons name="arrow-up" size={20} color={canSend ? '#fff' : '#fff'} />}
            </Pressable>
          </View>
          <View style={s.providerPickerHeader}>
            <Text style={s.providerPickerLabel}>AI PROVIDER</Text>
            <Text style={s.providerPickerHint}>{currentProvider ? currentProvider.model : 'Choose an enabled provider'}</Text>
          </View>
          {providersError ? (
            <Text style={s.providerError}>Could not load providers: {providersError}</Text>
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.providerPicker}>
            {providersLoading ? (
            <ActivityIndicator size="small" color={C.accent} style={{ marginHorizontal: 10, marginVertical: 8 }} />
            ) : providers.map((provider) => {
            const selected = provider.id === selectedProvider;
            return (
              <Pressable
                key={provider.id}
                onPress={() => provider.configured && !sending && !loadingMessages && setSelectedProvider(provider.id)}
                disabled={!provider.configured || sending || loadingMessages}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled: !provider.configured || sending || loadingMessages }}
                accessibilityLabel={`${provider.name}${provider.configured ? '' : ', API key not configured'}`}
                style={[s.providerOption, selected && s.providerOptionSelected, !provider.configured && s.providerOptionDisabled]}
              >
                <View style={s.providerNameRow}>
                  <Text style={[s.providerName, selected && s.providerNameSelected]}>{provider.name}</Text>
                  <Ionicons
                    name={!provider.configured ? 'lock-closed-outline' : selected ? 'checkmark-circle' : 'radio-button-off'}
                    size={14}
                    color={!provider.configured ? C.faint : selected ? '#fff' : C.muted}
                  />
                </View>
                <Text style={[s.providerModel, selected && s.providerModelSelected]} numberOfLines={1}>
                  {provider.configured ? provider.model : 'Add API key'}
                </Text>
              </Pressable>
            );
            })}
          </ScrollView>
          {!kbOpen ? (
            <Text style={s.disclaimer}>ManuAI uses your business records. Verify important decisions against the originals.</Text>
          ) : null}
        </View>

        {/* History drawer */}
        <Modal visible={historyOpen} transparent animationType="fade" onRequestClose={() => setHistoryOpen(false)} statusBarTranslucent>
          <View style={s.drawerOverlay}>
            <View style={[s.drawer, { paddingTop: Math.max(insets.top, 14), paddingBottom: Math.max(insets.bottom, 14) }]}>
              <View style={s.drawerHeader}>
                <Text style={s.drawerTitle}>Chats</Text>
                <Pressable onPress={() => setHistoryOpen(false)} hitSlop={10} accessibilityLabel="Close">
                  <Ionicons name="close" size={24} color={C.ink} />
                </Pressable>
              </View>

              <Pressable onPress={startNewChat} style={({ pressed }) => [s.newChatRow, pressed && { backgroundColor: C.surface }]}>
                <Ionicons name="create-outline" size={20} color={C.ink} />
                <Text style={s.newChatText}>New chat</Text>
              </Pressable>

              <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {loadingThreads && !threads ? <ActivityIndicator color={C.ink} style={{ margin: 20 }} /> : null}
                {(threads || []).map((thread) => (
                  <View key={thread.id} style={[s.threadRow, thread.id === threadId && s.threadSelected]}>
                    <Pressable onPress={() => chooseThread(thread)} style={s.threadMain}>
                      <Text style={s.threadTitle} numberOfLines={1}>{thread.title || 'New chat'}</Text>
                      <Text style={s.threadDate}>{fmtDateTime(thread.updated_at)}</Text>
                    </Pressable>
                    <Pressable onPress={() => removeThread(thread)} style={s.deleteThread} accessibilityLabel={`Delete ${thread.title}`} hitSlop={6}>
                      <Ionicons name="trash-outline" size={17} color={C.muted} />
                    </Pressable>
                  </View>
                ))}
                {(!threads || threads.length === 0) && !loadingThreads ? (
                  <Empty icon="chatbubbles-outline" title="No saved chats yet" hint="Start a conversation and it will appear here." />
                ) : null}
              </ScrollView>
            </View>
            <Pressable style={s.drawerScrim} onPress={() => setHistoryOpen(false)} />
          </View>
        </Modal>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  page: { flex: 1, backgroundColor: C.bg },

  header: { flexDirection: 'row', alignItems: 'center', height: 52, paddingHorizontal: 8, backgroundColor: C.bg },
  headerBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22 },
  headerCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  headerTitle: { color: C.accent, fontSize: 17, fontWeight: '700' },

  messageList: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },

  userRow: { alignItems: 'flex-end', marginBottom: 18 },
  userBubble: { maxWidth: '82%', backgroundColor: C.accent, borderRadius: 22, borderBottomRightRadius: 6, paddingHorizontal: 16, paddingVertical: 10 },
  userText: { color: '#FFFFFF', fontSize: 16, lineHeight: 23 },
  userActions: { flexDirection: 'row', marginTop: 2, marginRight: 2 },

  assistantRow: { marginBottom: 22, paddingRight: 6 },
  assistantActions: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 6, marginLeft: -6 },
  actionIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  messageTime: { color: C.faint, fontSize: 11, marginLeft: 8 },
  providerByline: { color: C.accentMid, fontSize: 10, fontWeight: '700', marginLeft: 4 },
  sources: { color: C.muted, fontSize: 12, marginTop: 8 },

  quotedMessage: { borderLeftWidth: 3, borderLeftColor: colors.gold, paddingLeft: 9, marginBottom: 6, paddingVertical: 2 },
  quoteText: { color: C.muted, fontSize: 13, lineHeight: 18 },

  welcomeContent: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingBottom: 30 },
  welcomeIcon: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
  welcomeTitle: { color: C.ink, fontSize: 26, fontWeight: '600', textAlign: 'center', paddingHorizontal: 24 },
  chipRow: { paddingHorizontal: 16, gap: 10, paddingTop: 28 },
  chip: { width: 168, minHeight: 92, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg, justifyContent: 'space-between', gap: 10 },
  chipText: { color: C.ink, fontSize: 14, lineHeight: 19 },

  centerState: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centerHint: { color: C.muted, marginTop: 10, fontSize: 13 },

  typingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 },
  typingText: { color: C.muted, fontSize: 14 },

  replyPreview: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: C.surface, borderRadius: 14 },
  replyLabel: { color: C.ink, fontSize: 12, fontWeight: '600' },
  replyText: { color: C.muted, fontSize: 12, marginTop: 1 },

  sendError: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, marginHorizontal: 12, marginBottom: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: C.dangerTint },
  sendErrorText: { flex: 1, color: C.danger, fontSize: 12, lineHeight: 17 },

  composerArea: { paddingTop: 6, paddingHorizontal: 12, backgroundColor: C.bg },
  composer: { flexDirection: 'row', alignItems: 'flex-end', backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: 26, paddingLeft: 8, paddingRight: 6, paddingVertical: 6 },
  input: { flex: 1, maxHeight: 130, minHeight: 36, paddingHorizontal: 10, paddingTop: Platform.OS === 'ios' ? 8 : 6, paddingBottom: Platform.OS === 'ios' ? 8 : 6, color: C.ink, fontSize: 16, lineHeight: 22 },
  sendButton: { width: 36, height: 36, borderRadius: 18, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
  sendButtonOff: { backgroundColor: '#B9C9BF' },
  providerPickerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 5, paddingTop: 10, paddingBottom: 5 },
  providerPickerLabel: { color: C.muted, fontSize: 9, fontWeight: '900', letterSpacing: 1 },
  providerPickerHint: { flex: 1, color: C.faint, fontSize: 9, textAlign: 'right' },
  providerPicker: { flexDirection: 'row', gap: 7, paddingBottom: 5 },
  providerOption: { width: 128, minHeight: 46, justifyContent: 'center', paddingHorizontal: 9, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.bg },
  providerOptionSelected: { backgroundColor: C.accent, borderColor: C.accent },
  providerOptionDisabled: { opacity: 0.53, backgroundColor: '#F3F4F2' },
  providerNameRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  providerName: { color: C.ink, fontSize: 11, fontWeight: '800' },
  providerNameSelected: { color: '#fff' },
  providerModel: { color: C.muted, fontSize: 8, marginTop: 4 },
  providerModelSelected: { color: 'rgba(255,255,255,0.78)' },
  providerError: { color: C.danger, fontSize: 10, lineHeight: 14, marginBottom: 3 },
  disclaimer: { color: C.faint, fontSize: 11, textAlign: 'center', paddingTop: 8, paddingHorizontal: 12 },

  drawerOverlay: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.35)' },
  drawer: { width: '84%', maxWidth: 360, backgroundColor: C.bg, paddingHorizontal: 14 },
  drawerScrim: { flex: 1 },
  drawerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10, paddingHorizontal: 4 },
  drawerTitle: { color: C.ink, fontSize: 22, fontWeight: '700' },
  newChatRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, paddingVertical: 12, borderRadius: 12, marginBottom: 8 },
  newChatText: { color: C.ink, fontSize: 16, fontWeight: '500' },
  threadRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 12 },
  threadSelected: { backgroundColor: C.surface },
  threadMain: { flex: 1, paddingVertical: 11, paddingHorizontal: 10 },
  threadTitle: { color: C.ink, fontSize: 15, fontWeight: '500' },
  threadDate: { color: C.faint, fontSize: 11, marginTop: 3 },
  deleteThread: { padding: 12 },
});