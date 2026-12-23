import { useEffect, useRef, type ComponentType } from 'react';
import { StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

// shortcut: los tipos de react-native-webview (iOS & Android & Windows) se intersecan a `never` con TS 6; tipado mínimo a mano.
type WebViewRef = { injectJavaScript(js: string): void };
const Web = WebView as unknown as ComponentType<Record<string, unknown> & { ref?: React.Ref<WebViewRef> }>;

type Pt = { lat: number; lon: number };

const HTML = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>html,body,#m{margin:0;height:100%}</style></head><body><div id="m"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
var map=L.map('m',{zoomControl:false}).setView([-31.43,-62.08],14);map.attributionControl.setPrefix(false);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; OpenStreetMap'}).addTo(map);
var meM=null,pkM=null;
function dot(p,c){return L.circleMarker([p.lat,p.lon],{radius:9,color:'#fff',weight:2,fillColor:c,fillOpacity:1}).addTo(map);}
window.setPoints=function(me,pk){
  if(meM){map.removeLayer(meM);meM=null;} if(pkM){map.removeLayer(pkM);pkM=null;}
  if(me)meM=dot(me,'#2563eb'); if(pk)pkM=dot(pk,'#16a34a');
  if(me&&pk)map.fitBounds([[me.lat,me.lon],[pk.lat,pk.lon]],{padding:[50,50],maxZoom:17});
  else if(me)map.setView([me.lat,me.lon],map.getZoom());
  else if(pk)map.setView([pk.lat,pk.lon],16);
};
</script></body></html>`;

export function MapWeb({ me, target }: { me: Pt | null; target: Pt | null }) {
  const ref = useRef<WebViewRef>(null);
  const ready = useRef(false);
  const inject = () => {
    ref.current?.injectJavaScript(`window.setPoints&&window.setPoints(${JSON.stringify(me)},${JSON.stringify(target)});true;`);
  };
  useEffect(() => { if (ready.current) inject(); }, [me?.lat, me?.lon, target?.lat, target?.lon]);
  return (
    <Web
      ref={ref}
      style={styles.map}
      originWhitelist={['*']}
      source={{ html: HTML, baseUrl: 'https://localhost' }}
      onLoadEnd={() => { ready.current = true; inject(); }}
    />
  );
}

const styles = StyleSheet.create({ map: { flex: 1 } });
