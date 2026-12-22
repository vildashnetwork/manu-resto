

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Dimensions, FlatList, Keyboard, Modal, Platform,
  Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import * as Speech from 'expo-speech';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Empty, useLoad } from '../src/components/ui';
import AIMessageContent from '../src/components/AIMessageContent';
import AIQuickAnswers from '../src/components/AIQuickAnswers';
import {
  createAIThread, deleteAIThread, getAIProviders, getAIThread, getAIThreads, sendAIMessage, transcribeAudio,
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
  deploy: 'Deploy',
  aimlapi: 'AI/ML API',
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

function speechLocale(language) {
  const locales = {
    english: 'en-US',
    french: 'fr-FR',
    spanish: 'es-ES',
    portuguese: 'pt-PT',
    german: 'de-DE',
    italian: 'it-IT',
  };
  return locales[String(language || '').toLowerCase()];
}

function speechChunks(content) {
  const text = String(content || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*\|?[-:| ]+\|?\s*$/gm, '')
    .replace(/[|*_~#>`]/g, '')
    .replace(/https?:\/\/\S+/g, ' link ')
    .replace(/\s+/g, ' ')
    .trim();
  const limit = Math.max(100, (Number(Speech.maxSpeechInputLength) || 2000) - 100);
  const chunks = [];
  let remaining = text;
  while (remaining.length > limit) {
    let splitAt = remaining.lastIndexOf(' ', limit);
    if (splitAt < limit * 0.6) splitAt = limit;
    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export default function ManuAI() {
  const [threads, reloadThreads, loadingThreads] = useLoad(getAIThreads);
  const [providers, setProviders] = useState([]);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [providersError, setProvidersError] = useState('');
  const [selectedProvider, setSelectedProvider] = useState('groq');
  const [threadId, setThreadId] = useState('');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [quickAnswersOpen, setQuickAnswersOpen] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sending, setSending] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [sendError, setSendError] = useState('');
  const [speechLanguage, setSpeechLanguage] = useState('');
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const rootRef = useRef(null);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(audioRecorder);
  const audioRecorderRef = useRef(audioRecorder);
  audioRecorderRef.current = audioRecorder;
  const recordingRef = useRef(false);
  const speechTokenRef = useRef(0);
  const speechLanguageRef = useRef('');
  const insets = useSafeAreaInsets();
  const { inset: kbInset, open: kbOpen } = useKeyboardInset(rootRef);

  const currentThread = (threads || []).find((thread) => thread.id === threadId);
  const canSend = !!draft.trim() && !sending;
  const currentProvider = providers.find((provider) => provider.id === selectedProvider);

  useEffect(() => {
    speechLanguageRef.current = speechLanguage;
  }, [speechLanguage]);

  useEffect(() => () => {
    speechTokenRef.current += 1;
    Speech.stop().catch((error) => console.error('Could not stop ManuAI speech playback.', error));
    if (recordingRef.current) {
      audioRecorderRef.current.stop().catch((error) => console.error('Could not stop the voice recording.', error));
    }
  }, []);

  useEffect(() => {
    let active = true;
    getAIProviders()
      .then((availableProviders) => {
        if (!active) return;
        setProviders(availableProviders);
        setProvidersError('');
        setSelectedProvider((current) => availableProviders.some((provider) => provider.id === current && provider.configured)
          ? current
          : (availableProviders.find((provider) => provider.id === 'groq' && provider.configured)?.id
            || availableProviders.find((provider) => provider.configured)?.id
            || availableProviders[0]?.id
            || 'groq'));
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

  function speakAnswer(content, language = speechLanguageRef.current) {
    const chunks = speechChunks(content);
    if (!chunks.length) return;
    const token = speechTokenRef.current + 1;
    speechTokenRef.current = token;
    const locale = speechLocale(language);
    setSpeaking(true);

    const speakNext = () => {
      if (speechTokenRef.current !== token) return;
      const chunk = chunks.shift();
      if (!chunk) {
        setSpeaking(false);
        return;
      }
      Speech.speak(chunk, {
        ...(locale ? { language: locale } : {}),
        onDone: speakNext,
        onStopped: () => {
          if (speechTokenRef.current === token) setSpeaking(false);
        },
        onError: (error) => {
          if (speechTokenRef.current !== token) return;
          setSpeaking(false);
          Alert.alert('Cannot speak response', error.message || 'Check that your device has a speech voice installed.');
        },
      });
    };
    speakNext();
  }

  async function stopSpeech() {
    speechTokenRef.current += 1;
    try {
      await Speech.stop();
    } finally {
      setSpeaking(false);
    }
  }

  async function startVoiceRecording() {
    if (transcribing || (sending && !speaking) || recordingRef.current) return;
    try {
      setSendError('');
      if (speaking) await stopSpeech();
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert('Microphone permission needed', 'Allow microphone access to ask ManuAI a voice question.');
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
      recordingRef.current = true;
    } catch (error) {
      recordingRef.current = false;
      setSendError(error.message || 'Could not start voice recording.');
    }
  }

  async function finishVoiceRecording() {
    if (!recordingRef.current) return;
    recordingRef.current = false;
    setTranscribing(true);
    setSendError('');
    try {
      await audioRecorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      const transcription = await transcribeAudio(audioRecorder.uri);
      const text = transcription.text?.trim();
      if (!text) throw new Error('No speech was detected. Try again and speak clearly.');
      setSpeechLanguage(transcription.language || '');
      setDraft(text);
      setTranscribing(false);
      await send(text, { speakResponse: true, language: transcription.language });
    } catch (error) {
      setSendError(error.message || 'Could not transcribe the voice recording.');
    } finally {
      setTranscribing(false);
    }
  }

  async function send(text = draft, options = {}) {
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
      setSelectedProvider(result.thread.provider || selectedProvider);
      setReplyTo(null);
      if (options.speakResponse) speakAnswer(result.assistantMessage.content, options.language);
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
          <ActionIcon
            name={speaking ? 'stop-circle-outline' : 'volume-high-outline'}
            label={speaking ? 'Stop speaking' : 'Read response aloud'}
            onPress={() => {
              if (speaking) {
                stopSpeech().catch((error) => Alert.alert('Cannot stop speech', error.message || 'Please try again.'));
              } else {
                speakAnswer(item.content);
              }
            }}
          />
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
          <Pressable onPress={() => setQuickAnswersOpen(true)} style={s.headerBtn} accessibilityLabel="Open quick business answers" hitSlop={6}>
            <Ionicons name="flash-outline" size={22} color={C.accent} />
          </Pressable>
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
              {!kbOpen ? (
                <Pressable onPress={() => setQuickAnswersOpen(true)} style={({ pressed }) => [s.quickAnswersBanner, pressed && { opacity: 0.85 }]}>
                  <View style={s.quickAnswersIcon}><Ionicons name="flash" size={17} color={C.accent} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.quickAnswersTitle}>Quick business answers</Text>
                    <Text style={s.quickAnswersHint}>Live sales, debt and stock insights · no AI credits</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={C.accentMid} />
                </Pressable>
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
            <Pressable onPress={() => setQuickAnswersOpen(true)} accessibilityRole="button" style={s.quickAnswersErrorLink}>
              <Text style={s.quickAnswersErrorText}>View live answers without AI</Text>
            </Pressable>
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
              onPress={() => recorderState.isRecording || recordingRef.current ? finishVoiceRecording() : startVoiceRecording()}
              disabled={transcribing || (sending && !speaking)}
              accessibilityRole="button"
              accessibilityLabel={recorderState.isRecording || recordingRef.current
                ? 'Stop recording and send voice question'
                : speaking ? 'Interrupt speech and ask a voice question' : 'Ask ManuAI by voice'}
              style={[
                s.voiceButton,
                (recorderState.isRecording || recordingRef.current) && s.voiceButtonRecording,
                (transcribing || (sending && !speaking)) && s.sendButtonOff,
              ]}
            >
              {transcribing
                ? <ActivityIndicator size="small" color={C.accent} />
                : <Ionicons
                  name={recorderState.isRecording || recordingRef.current ? 'stop' : 'mic-outline'}
                  size={19}
                  color={recorderState.isRecording || recordingRef.current ? '#fff' : C.accent}
                />}
            </Pressable>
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
          {recorderState.isRecording || recordingRef.current ? (
            <Text style={s.voiceStatus}>Listening… Tap stop when you are done.</Text>
          ) : transcribing ? (
            <Text style={s.voiceStatus}>Transcribing your question…</Text>
          ) : speaking ? (
            <Text style={s.voiceStatus}>Speaking answer — tap the microphone to interrupt.</Text>
          ) : null}
          <View style={s.providerPickerHeader}>
            <Text style={s.providerPickerLabel}>MANUAI TRAINERS</Text>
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

        <AIQuickAnswers visible={quickAnswersOpen} onClose={() => setQuickAnswersOpen(false)} />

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
  quickAnswersBanner: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginTop: 16, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: C.line, backgroundColor: C.surface },
  quickAnswersIcon: { width: 34, height: 34, borderRadius: 12, backgroundColor: '#E8EFEA', alignItems: 'center', justifyContent: 'center' },
  quickAnswersTitle: { color: C.ink, fontSize: 12, fontWeight: '800' },
  quickAnswersHint: { color: C.muted, fontSize: 10, marginTop: 3 },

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
  quickAnswersErrorLink: { position: 'absolute', right: 12, bottom: 7 },
  quickAnswersErrorText: { color: C.accent, fontSize: 10, fontWeight: '800', textDecorationLine: 'underline' },

  composerArea: { paddingTop: 6, paddingHorizontal: 12, backgroundColor: C.bg },
  composer: { flexDirection: 'row', alignItems: 'flex-end', backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, borderRadius: 26, paddingLeft: 8, paddingRight: 6, paddingVertical: 6 },
  input: { flex: 1, maxHeight: 130, minHeight: 36, paddingHorizontal: 10, paddingTop: Platform.OS === 'ios' ? 8 : 6, paddingBottom: Platform.OS === 'ios' ? 8 : 6, color: C.ink, fontSize: 16, lineHeight: 22 },
  voiceButton: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#E8EFEA', alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
  voiceButtonRecording: { backgroundColor: C.danger },
  voiceStatus: { color: C.accentMid, fontSize: 11, paddingHorizontal: 14, paddingTop: 6 },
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