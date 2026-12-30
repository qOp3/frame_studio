import { useEffect } from 'react';
import { sampleUrl } from './samples';
import { useStudio } from './store';
import { Panel } from './ui/Panel';
import { Viewer } from './viewer/Viewer';

export function App() {
  useEffect(() => {
    if (!useStudio.getState().model) void useStudio.getState().loadUrl(sampleUrl('bottom.obj'), 'bottom.obj');
  }, []);
  return (
    <>
      <Panel />
      <main><Viewer /></main>
    </>
  );
}
