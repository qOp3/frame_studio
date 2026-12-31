import { useEffect } from 'react';
import { sampleUrl } from './samples';
import { useStudio } from './store';
import { Panel } from './ui/Panel';
import { StatusBar } from './ui/StatusBar';
import { Viewer } from './viewer/Viewer';

export function App() {
  useEffect(() => {
    if (!useStudio.getState().model) void useStudio.getState().loadUrl(sampleUrl('bottom.obj'), 'bottom.obj');
  }, []);
  return (
    <>
      <Panel />
      <main>
        <div className="view"><Viewer /></div>
        <StatusBar />
      </main>
    </>
  );
}
