import Constants from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';
import { serverUrl } from './src/serverUrl';

const url = serverUrl(Constants.expoConfig?.hostUri, process.env.EXPO_PUBLIC_SERVER_URL);

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Central — Chofer</Text>
      <Text>{url}</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 22, fontWeight: '600', marginBottom: 8 },
});
