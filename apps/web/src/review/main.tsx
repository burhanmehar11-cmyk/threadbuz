import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './review.css';
import { Review } from './Review.tsx';

createRoot(document.getElementById('root')!).render(<StrictMode><Review locator={location.pathname.slice('/review/'.length)} /></StrictMode>);
