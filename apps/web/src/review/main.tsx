import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './review.css';
import { Client } from './Client.tsx';
import { Review } from './Review.tsx';

const [, kind, locator = ''] = location.pathname.split('/');
createRoot(document.getElementById('root')!).render(<StrictMode>{kind === 'client' ? <Client locator={locator} /> : <Review locator={locator} />}</StrictMode>);
