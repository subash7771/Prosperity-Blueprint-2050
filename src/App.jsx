import { BrowserRouter, Route, Routes } from 'react-router-dom';
import LegacyPage from './LegacyPage.jsx';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<LegacyPage />}>
          <Route index element={null} />
          <Route path=":section" element={null} />
          <Route path="*" element={null} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}
