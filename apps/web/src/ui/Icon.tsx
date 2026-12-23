import type { LucideIcon } from 'lucide-react';

export {
  Archive, ArrowDown, ArrowLeft, ArrowRight, AtSign, Bell, BellOff, Bold, Bookmark, BookmarkCheck, Building2, Check, CheckCheck, ChevronDown,
  ChevronRight, Circle, CircleAlert, CircleHelp, Clock, ClipboardCheck, CodeXml, Copy, CreditCard, Download, Ellipsis, Eye, EyeOff, File,
  FileImage, FileText, Hash, History, House, Images, Italic, KeyRound, Laptop, Link2, List, ListFilter, LockKeyhole, LogOut, Mail, MailOpen, Menu,
  MessageCircle, MessageSquare, MessageSquareText, MessagesSquare, Moon, PanelLeft, PenLine, Pin, PinOff, Plus, Printer, RefreshCw,
  Search, SendHorizontal, Settings2, Shield, Smartphone, Smile, SquarePen, Star, Strikethrough, Sun, Trash2, Type, Undo2, UserPlus, UserRound, Zap,
  Users, WifiOff, X, ZoomIn, ZoomOut,
} from 'lucide-react';

export function Icon({ as: Component, size = 18, fill }: { as: LucideIcon; size?: number; fill?: boolean }) {
  return <Component size={size} strokeWidth={1.85} aria-hidden="true" focusable="false" {...(fill ? { fill: 'currentColor' } : {})} />;
}
