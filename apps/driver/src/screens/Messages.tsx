import type { MessageView } from '@central/core';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioPlayer, useAudioRecorder } from 'expo-audio';
import { FileSystemUploadType, uploadAsync } from 'expo-file-system/legacy';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import type { useDriver } from '../useDriver';

type Driver = ReturnType<typeof useDriver>;

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });

export function Messages({ d, onBack }: { d: Driver; onBack: () => void }) {
  const { s, base, token, dispatch } = d;
  const player = useAudioPlayer(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [playError, setPlayError] = useState<string | null>(null); // id del mensaje que falló
  const [recording, setRecording] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const held = useRef(false); // el dedo sigue apoyado en el botón
  const [failedUri, setFailedUri] = useState<string | null>(null); // grabación sin enviar

  // Sin esto, con el interruptor de silencio del iPhone no se oye el audio si nunca se grabó.
  useEffect(() => { void setAudioModeAsync({ playsInSilentMode: true }).catch(() => {}); }, []);

  const play = (m: MessageView) => {
    setPlayError(null);
    try {
      player.replace({ uri: base + m.audioUrl, headers: { Authorization: 'Bearer ' + token } });
      player.play();
    } catch {
      setPlayError(m.id);
    }
  };

  const upload = async (uri: string) => {
    setFailedUri(null);
    try {
      const r = await uploadAsync(`${base}/messages/audio?to=operators`, uri, {
        httpMethod: 'POST',
        uploadType: FileSystemUploadType.BINARY_CONTENT,
        headers: { 'content-type': 'audio/mp4', Authorization: 'Bearer ' + token },
      });
      if (r.status !== 201) throw new Error(String(r.status));
      // El servidor no reenvía el audio al emisor: se agrega la respuesta para verlo como "Vos".
      dispatch({ t: 'server', msg: { t: 'message', msg: JSON.parse(r.body) as MessageView } });
    } catch {
      setFailedUri(uri);
    }
  };

  const start = async () => {
    setMicError(null);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) { setMicError('Activá el micrófono para enviar audios'); return; }
      if (!held.current) return;
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      if (!held.current) return; // soltó mientras se pedía permiso o se preparaba
      recorder.record();
      setRecording(true);
    } catch {
      setMicError('No se pudo grabar');
    }
  };

  const stop = async () => {
    if (!recording) return;
    setRecording(false);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    } catch { /* se intenta enviar igual si hay archivo */ }
    if (recorder.uri) await upload(recorder.uri);
    else setMicError('No se pudo grabar');
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={onBack}><Text style={styles.back}>Volver</Text></Pressable>
        <Text style={styles.title}>Mensajes</Text>
      </View>
      <FlatList
        data={[...s.messages].reverse()}
        inverted
        keyExtractor={(m) => m.id}
        ListEmptyComponent={<Text style={styles.empty}>Sin mensajes</Text>}
        renderItem={({ item: m }) => (
          <View style={styles.msg}>
            <Text style={styles.meta}>{hhmm(m.at)} · {m.to === 'operators' ? 'Vos' : 'Central'}</Text>
            {m.audioUrl ? (
              <View>
                <Pressable style={styles.play} onPress={() => play(m)}><Text style={styles.playText}>▶︎ Audio</Text></Pressable>
                {playError === m.id && (
                  <Pressable onPress={() => play(m)}>
                    <Text style={styles.error}>No se pudo reproducir. Reintentar</Text>
                  </Pressable>
                )}
              </View>
            ) : <Text style={styles.text}>{m.text}</Text>}
          </View>
        )}
      />
      {micError && <Text style={styles.error}>{micError}</Text>}
      {failedUri && (
        <Pressable onPress={() => void upload(failedUri)}>
          <Text style={styles.error}>No se envió. Reintentar</Text>
        </Pressable>
      )}
      <Pressable style={[styles.talk, recording && styles.talking]} onPressIn={() => { held.current = true; void start(); }} onPressOut={() => { held.current = false; void stop(); }}>
        <Text style={styles.talkText}>{recording ? 'Grabando… soltá para enviar' : 'Mantener para hablar'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#fff', paddingTop: 48 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 12, gap: 16 },
  back: { color: '#1a73e8', fontSize: 18 },
  title: { fontSize: 22, fontWeight: '800' },
  empty: { textAlign: 'center', padding: 24, color: '#6b7280', transform: [{ scaleY: -1 }] },
  msg: { paddingHorizontal: 16, paddingVertical: 8 },
  meta: { color: '#6b7280', fontSize: 13, marginBottom: 2 },
  text: { fontSize: 18 },
  play: { alignSelf: 'flex-start', backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 18 },
  playText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  error: { color: '#c62828', fontWeight: '600', textAlign: 'center', padding: 8 },
  talk: { margin: 16, marginBottom: 32, backgroundColor: '#2563eb', borderRadius: 16, paddingVertical: 28, alignItems: 'center' },
  talking: { backgroundColor: '#c62828' },
  talkText: { color: '#fff', fontSize: 20, fontWeight: '800' },
});
