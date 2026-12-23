import type { LucideIcon } from 'lucide-react';

export {
  Archive, ArrowDown, ArrowLeft, ArrowRight, AtSign, AlarmClock, Bell, BellOff, Bold, Bookmark, BookmarkCheck, Building2, Check, CheckCheck, ChevronDown, ChevronUp,
  ChevronRight, Circle, CircleAlert, CircleCheck, CircleHelp, Clock, ClipboardCheck, CodeXml, Copy, CreditCard, Download, Ellipsis, Eye, EyeOff, File,
  FileImage, FileText, Folder, FolderPlus, Forward, Hash, History, House, Images, Italic, KeyRound, Laptop, Link2, List, ListFilter, LockKeyhole, LogOut, Mail, MailOpen, Menu,
  MessageCircle, MessageSquare, MessageSquareText, MessagesSquare, Mic, MicOff, MonitorUp, Moon, PanelLeft, PenLine, Phone, PhoneOff, Pin, PinOff, Play, Plus, Printer, RefreshCw,
  Search, SendHorizontal, Settings2, Shield, Smartphone, Smile, SquarePen, Square, Star, Strikethrough, Sun, Trash2, Type, Undo2, UserPlus, UserRound, Zap,
  Users, Video, VideoOff, WifiOff, X, ZoomIn, ZoomOut,
} from 'lucide-react';

export function Icon({ as: Component, size = 18, fill }: { as: LucideIcon; size?: number; fill?: boolean }) {
  return <Component size={size} strokeWidth={1.85} aria-hidden="true" focusable="false" {...(fill ? { fill: 'currentColor' } : {})} />;
}
