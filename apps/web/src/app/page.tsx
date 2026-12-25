'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import ReactMarkdown from 'react-markdown';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudSun,
  Eye,
  EyeOff,
  Flame,
  History,
  LocateFixed,
  LogIn,
  LogOut,
  Mic,
  MicOff,
  Package,
  Send,
  ShieldAlert,
  ShoppingBag,
  Sparkles,
  Trash2,
  User,
  Volume2,
  VolumeX,
  Wrench,
  XCircle,
} from 'lucide-react';

function normalizeApiUrl(raw?: string): string {
  const trimmed = (raw || 'http://localhost:4000').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

const API_URL = normalizeApiUrl(process.env.NEXT_PUBLIC_API_URL);

interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  diet: 'veg' | 'jain' | 'eggetarian' | 'nonveg';
  allergens: string[];
  defaultBudget: number;
}

interface CartState {
  restaurant: { id: string; name: string; city: string; isOpen: boolean } | null;
  items: Array<{
    id: string;
    dishId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  itemCount: number;
  totalAmount: number;
  etaMinutes: number;
  exceedsBudget: boolean;
  requiresHighValueConfirmation: boolean;
}

interface OrderState {
  orderId: string;
  restaurantId: string;
  restaurantName?: string;
  status: string;
  totalAmount: number;
  etaMinutes: number;
  items: Array<{ dishId: string; name: string; quantity: number; unitPrice: number }>;
  createdAt?: string;
}

const ORDER_STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

function TwiggyLogo({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="twiggyGrad" x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF5200" />
          <stop offset="100%" stopColor="#FF8A00" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="12" fill="url(#twiggyGrad)" />
      {/* Cloche / Food Dome */}
      <path
        d="M10 24.5C10 18.977 14.477 14.5 20 14.5C25.523 14.5 30 18.977 30 24.5H10Z"
        fill="white"
        fillOpacity="0.95"
      />
      <rect x="8.5" y="26.5" width="23" height="2.6" rx="1.3" fill="white" />
      {/* Genie Sparkle */}
      <path
        d="M20 7.5L21.1 10.4L24 11.5L21.1 12.6L20 15.5L18.9 12.6L16 11.5L18.9 10.4L20 7.5Z"
        fill="#FFF3C4"
      />
    </svg>
  );
}

function formatToolLabel(
  name: string,
  input: Record<string, unknown> | undefined,
  output: Record<string, unknown> | undefined,
  done: boolean
): string {
  switch (name) {
    case 'search_restaurants': {
      const count = typeof output?.count === 'number' ? output.count : undefined;
      return done
        ? `Found ${count ?? ''} restaurants${input?.cuisine ? ` (${input.cuisine})` : ''}`.trim()
        : 'Searching nearby restaurants...';
    }
    case 'get_menu': {
      const restName = (output?.restaurant as { name?: string } | undefined)?.name;
      return done
        ? `Checked menu${restName ? ` • ${restName}` : ''}`
        : `Loading menu${input?.restaurantId ? ` (${input.restaurantId})` : ''}...`;
    }
    case 'add_to_cart':
      return done ? 'Updated your cart' : 'Updating cart...';
    case 'view_cart':
      return done ? 'Checked your cart' : 'Checking cart...';
    case 'preview_order':
      return done ? 'Prepared order preview' : 'Preparing order preview...';
    case 'place_order':
      return done ? 'Order placed' : 'Placing order...';
    case 'track_order':
      return done ? 'Checked live order status' : 'Checking order status...';
    case 'cancel_order':
      return done ? 'Cancelled order' : 'Cancelling order...';
    case 'update_profile':
      return done ? 'Updated your profile' : 'Updating profile...';
    default:
      return name;
  }
}

export default function GeniePage() {
  const [token, setToken] = useState<string>('');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [cart, setCart] = useState<CartState | null>(null);
  const [orders, setOrders] = useState<OrderState[]>([]);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [signupName, setSignupName] = useState('');
  const [signupCity, setSignupCity] = useState('Bengaluru');
  const [signupAddress, setSignupAddress] = useState('');
  const [signupCoords, setSignupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [signupDiet, setSignupDiet] = useState<'veg' | 'jain' | 'eggetarian' | 'nonveg'>('veg');
  const [signupAllergens, setSignupAllergens] = useState('');
  const [signupBudget, setSignupBudget] = useState('500');
  const [authError, setAuthError] = useState('');
  const [locating, setLocating] = useState(false);
  const [addressSuggestions, setAddressSuggestions] = useState<
    Array<{ label: string; lat: number; lng: number }>
  >([]);
  const [activeAddressField, setActiveAddressField] = useState<'signup' | 'edit' | null>(null);

  // Edit profile state
  const [editName, setEditName] = useState('');
  const [editCity, setEditCity] = useState('Bengaluru');
  const [editAddress, setEditAddress] = useState('');
  const [editCoords, setEditCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [editDiet, setEditDiet] = useState<'veg' | 'jain' | 'eggetarian' | 'nonveg'>('veg');
  const [editAllergens, setEditAllergens] = useState('');
  const [editBudget, setEditBudget] = useState('500');
  const [profileError, setProfileError] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);

  // Voice ordering state (Bonus)
  const [input, setInput] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(false);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [mobileTab, setMobileTab] = useState<'chat' | 'sidebar'>('chat');
  const chatEndRef = useRef<HTMLDivElement>(null);
  const tokenRef = useRef<string>('');
  tokenRef.current = token;
  const ttsEnabledRef = useRef<boolean>(false);
  ttsEnabledRef.current = ttsEnabled;

  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.onvoiceschanged = () => {
        window.speechSynthesis.getVoices();
      };
    }
  }, []);

  function speakNaturalReply(rawText: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const isHinglish =
      /\b(aap|aapka|aapke|bhai|kya|hai|hain|karo|kardo|chahiye|ke andar|bhejo|mera|meri|mein|batao|aur|nahi|haan)\b/i.test(
        rawText
      );

    // Turn structured order previews/confirmations into natural spoken summaries
    const restMatch = rawText.match(/Restaurant:\*?\*?\s*([^\n]+)/i);
    const totalMatch = rawText.match(/(?:Total(?:\s*Amount)?):\*?\*?\s*₹?\s*(\d+)/i);
    const etaMatch = rawText.match(/(?:Estimated Delivery Time|Delivery ETA|ETA):\*?\*?\s*~?(\d+)\s*min/i);

    let spokenText = rawText;
    if (/Order ID:/i.test(rawText) && restMatch) {
      const rest = restMatch[1].replace(/[*_`]/g, '').trim();
      const total = totalMatch ? `${totalMatch[1]} rupees` : '';
      const eta = etaMatch ? `${etaMatch[1]} minutes` : '';
      spokenText = isHinglish
        ? `${rest} se aapka${total ? ` ${total} ka` : ''} order place ho gaya hai${eta ? `, lagbhag ${eta} mein pahunch jayega` : ''}.`
        : `Your order from ${rest}${total ? ` for ${total}` : ''} has been placed${eta ? ` and will arrive in about ${eta}` : ''}.`;
    } else if (/(?:Order Summary|Order Preview|Updated Order Summary):/i.test(rawText) && restMatch) {
      const rest = restMatch[1].replace(/[*_`]/g, '').trim();
      const total = totalMatch ? `${totalMatch[1]} rupees` : '';
      const eta = etaMatch ? `${etaMatch[1]} minutes` : '';
      spokenText = isHinglish
        ? `${rest} se${total ? ` ${total} ka` : ''} order preview ready hai${eta ? `, ETA ${eta} hai` : ''}. Kya main order confirm kar doon?`
        : `Your order preview from ${rest}${total ? ` for ${total}` : ''} is ready${eta ? `, arriving in about ${eta}` : ''}. Should I place it?`;
    }

    const cleaned = spokenText
      .replace(/[*_`#>]/g, '')
      .replace(/₹\s*(\d+)/g, '$1 rupees')
      .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 420);
    if (!cleaned) return;

    const voices = window.speechSynthesis.getVoices();
    const scoreVoice = (v: SpeechSynthesisVoice): number => {
      let s = 0;
      const name = v.name.toLowerCase();
      const lang = v.lang.toLowerCase();
      if (name.includes('natural') || name.includes('online') || name.includes('neural')) s += 50;
      if (name.includes('google')) s += 40;
      if (isHinglish && lang.startsWith('hi-in')) s += 35;
      if (lang.startsWith('en-in')) s += 30;
      else if (lang.startsWith('hi-in')) s += 20;
      else if (lang.startsWith('en')) s += 10;
      if (name.includes('neerja') || name.includes('prabhat') || name.includes('swara')) s += 15;
      return s;
    };

    const bestVoice = [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];

    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(cleaned);
    if (bestVoice) {
      utter.voice = bestVoice;
      utter.lang = bestVoice.lang;
    } else {
      utter.lang = isHinglish ? 'hi-IN' : 'en-IN';
    }
    utter.rate = 1.04;
    utter.pitch = 1.0;
    window.speechSynthesis.speak(utter);
  }

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/chat',
        fetch: async (url, init) => {
          const activeToken =
            tokenRef.current ||
            (typeof window !== 'undefined' ? localStorage.getItem('twiggy_token') || '' : '');
          const headers = new Headers(init?.headers);
          if (activeToken) {
            headers.set('Authorization', `Bearer ${activeToken}`);
          }
          return fetch(url, { ...init, headers });
        },
      }),
    []
  );

  const { messages, setMessages, sendMessage, status } = useChat({
    transport,
    onFinish: ({ message }) => {
      refreshCartAndOrders();
      const textContent = message.parts
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join(' ');
      if (ttsEnabledRef.current && textContent) {
        speakNaturalReply(textContent);
      }
    },
  });

  const isLoading = status === 'submitted' || status === 'streaming';

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || isLoading || !token) return;
    sendMessage({ text: input });
    setInput('');
  }

  async function refreshCartAndOrders(explicitToken?: string) {
    const activeToken =
      explicitToken ||
      tokenRef.current ||
      (typeof window !== 'undefined' ? localStorage.getItem('twiggy_token') || '' : '');
    if (!activeToken) return;
    const headers = { Authorization: `Bearer ${activeToken}` };
    const [cartRes, ordersRes] = await Promise.all([
      fetch(`${API_URL}/api/cart`, { headers }),
      fetch(`${API_URL}/api/orders`, { headers }),
    ]);
    if (cartRes.ok) {
      const data = await cartRes.json();
      setCart(data.cart);
    }
    if (ordersRes.ok) {
      const data = await ordersRes.json();
      setOrders(data.orders ?? []);
    }
  }

  function loadSavedChatForUser(userId: string) {
    try {
      const raw = localStorage.getItem(`twiggy_chat_${userId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setMessages(parsed);
          return;
        }
      }
    } catch {
      // ignore corrupted localStorage
    }
    setMessages([]);
  }

  // Check saved session on first load; otherwise prompt login/signup
  useEffect(() => {
    const saved = localStorage.getItem('twiggy_token');
    if (saved) {
      fetch(`${API_URL}/api/profile`, { headers: { Authorization: `Bearer ${saved}` } })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.user) {
            setToken(saved);
            setUser(data.user);
            loadSavedChatForUser(data.user.id);
            refreshCartAndOrders(saved);
          } else {
            localStorage.removeItem('twiggy_token');
            setShowAuthModal(true);
          }
        })
        .catch(() => setShowAuthModal(true));
    } else {
      setShowAuthModal(true);
    }
  }, []);

  function applyAuthenticatedSession(nextToken: string, nextUser: UserProfile) {
    localStorage.setItem('twiggy_token', nextToken);
    tokenRef.current = nextToken;
    setToken(nextToken);
    setUser(nextUser);
    loadSavedChatForUser(nextUser.id);
    setCart(null);
    setOrders([]);
    setShowAuthModal(false);
    setEmail('');
    setPassword('');
    setAuthError('');
    refreshCartAndOrders(nextToken);
  }

  async function loginDemo() {
    setAuthError('');
    try {
      const res = await fetch(`${API_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'demo@twiggy.in', password: 'password123' }),
      });
      if (res.ok) {
        const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      setAuthError(`API returned non-JSON (${res.status}). Check NEXT_PUBLIC_API_URL.`);
      return;
    }
    const data = await res.json();
        applyAuthenticatedSession(data.token, data.user);
      } else {
        setAuthError('Demo user unavailable. Please sign up.');
      }
    } catch {
      setAuthError('Could not reach API server.');
    }
  }

  // SSE Live Order Tracking (G3)
  useEffect(() => {
    if (!token) return;
    const es = new EventSource(`${API_URL}/api/orders/stream/sse?token=${encodeURIComponent(token)}`);
    es.onmessage = (evt) => {
      try {
        const payload = JSON.parse(evt.data);
        if (payload.type === 'ORDER_UPDATE' && payload.order) {
          setOrders((prev) => {
            const idx = prev.findIndex((o) => o.orderId === payload.order.orderId);
            if (idx === -1) return [payload.order, ...prev];
            const copy = [...prev];
            copy[idx] = { ...copy[idx], ...payload.order };
            return copy;
          });
        }
      } catch {
        // ignore ping
      }
    };
    return () => es.close();
  }, [token]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Sync cart & orders immediately from tool outputs mid-stream and on stream completion
  useEffect(() => {
    const lastMsg = messages[messages.length - 1];
    if (lastMsg?.parts) {
      for (const part of lastMsg.parts) {
        const p = part as unknown as {
          type: string;
          state?: string;
          output?: { cart?: CartState; order?: OrderState; user?: UserProfile };
        };
        if (p.state === 'output-available' && p.output) {
          if (p.output.cart) {
            setCart(p.output.cart);
          }
          if (p.type === 'tool-update_profile' && p.output.user) {
            setUser(p.output.user);
            refreshCartAndOrders();
          }
          if (p.type === 'tool-place_order' && p.output.order) {
            setCart(null);
            setOrders((prev) => {
              const exists = prev.some((o) => o.orderId === p.output!.order!.orderId);
              return exists ? prev : [p.output!.order!, ...prev];
            });
          }
        }
      }
    }
  }, [messages]);

  useEffect(() => {
    if (token && status === 'ready') {
      refreshCartAndOrders(token);
      if (user?.id) {
        try {
          localStorage.setItem(`twiggy_chat_${user.id}`, JSON.stringify(messages));
        } catch {
          // ignore quota errors
        }
      }
    }
  }, [status, token, messages, user?.id]);

  async function geocodeAddress(address: string, city: string): Promise<{ lat: number; lng: number } | null> {
    try {
      const q = encodeURIComponent(`${address}, ${city}, India`);
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${q}&limit=1`, {
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as Array<{ lat: string; lon: string }>;
      if (data[0]) {
        return { lat: Number(data[0].lat), lng: Number(data[0].lon) };
      }
    } catch {
      // fallback to city centroid on backend
    }
    return null;
  }

  // Debounced address autocomplete via OpenStreetMap Nominatim (free, no key)
  useEffect(() => {
    if (!activeAddressField) return;
    const query = (activeAddressField === 'signup' ? signupAddress : editAddress).trim();
    const city = activeAddressField === 'signup' ? signupCity : editCity;
    if (query.length < 3) {
      setAddressSuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const q = encodeURIComponent(`${query}, ${city}, India`);
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${q}&limit=4`,
          { signal: AbortSignal.timeout(3000) }
        );
        if (!res.ok) return;
        const data = (await res.json()) as Array<{ display_name: string; lat: string; lon: string }>;
        setAddressSuggestions(
          data.map((d) => ({
            label: d.display_name.split(',').slice(0, 3).join(',').trim(),
            lat: Number(d.lat),
            lng: Number(d.lon),
          }))
        );
      } catch {
        setAddressSuggestions([]);
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [signupAddress, editAddress, signupCity, editCity, activeAddressField]);

  function detectLiveLocation(target: 'signup' | 'edit') {
    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      const msg = 'Geolocation is not supported by your browser.';
      if (target === 'signup') setAuthError(msg);
      else setProfileError(msg);
      return;
    }
    setLocating(true);
    if (target === 'signup') setAuthError('');
    else setProfileError('');

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        let resolvedAddress = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
        let matchedCity: string | null = null;

        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`,
            { signal: AbortSignal.timeout(4000) }
          );
          if (res.ok) {
            const data = (await res.json()) as {
              display_name?: string;
              address?: { city?: string; town?: string; state_district?: string; suburb?: string; road?: string };
            };
            if (data.display_name) {
              resolvedAddress = data.display_name.split(',').slice(0, 3).join(',').trim();
            }
            const rawCity =
              data.address?.city || data.address?.town || data.address?.state_district || '';
            const supported = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'];
            matchedCity =
              supported.find((c) => rawCity.toLowerCase().includes(c.toLowerCase())) ||
              (rawCity.toLowerCase().includes('bangalore') ? 'Bengaluru' : null);
          }
        } catch {
          // keep lat/lng string fallback
        }

        if (target === 'signup') {
          setSignupAddress(resolvedAddress);
          setSignupCoords({ lat, lng });
          if (matchedCity) setSignupCity(matchedCity);
        } else {
          setEditAddress(resolvedAddress);
          setEditCoords({ lat, lng });
          if (matchedCity) setEditCity(matchedCity);
        }
        setLocating(false);
      },
      () => {
        const msg = 'Could not access live location. Please allow location permission or enter address manually.';
        if (target === 'signup') setAuthError(msg);
        else setProfileError(msg);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  function openEditProfile() {
    if (!user) return;
    setEditName(user.name);
    setEditCity(user.city);
    setEditAddress(user.address);
    setEditCoords(null);
    setEditDiet(user.diet);
    setEditAllergens(user.allergens.join(', '));
    setEditBudget(String(user.defaultBudget));
    setProfileError('');
    setShowProfileModal(true);
  }

  async function handleProfileSave(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setProfileSaving(true);
    setProfileError('');
    try {
      const resolvedCoords = editCoords ?? (await geocodeAddress(editAddress.trim(), editCity));
      const res = await fetch(`${API_URL}/api/profile`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: editName.trim() || user?.name,
          city: editCity,
          address: editAddress.trim(),
          ...(resolvedCoords ? { lat: resolvedCoords.lat, lng: resolvedCoords.lng } : {}),
          diet: editDiet,
          allergens: editAllergens
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
          defaultBudget: Number(editBudget) || 500,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      setAuthError(`API returned non-JSON (${res.status}). Check NEXT_PUBLIC_API_URL.`);
      return;
    }
    const data = await res.json();
      if (!res.ok) {
        setProfileError(data.message || 'Failed to update profile');
        return;
      }
      setUser(data.user);
      setShowProfileModal(false);
      refreshCartAndOrders(token);
    } catch {
      setProfileError('Could not reach API server.');
    } finally {
      setProfileSaving(false);
    }
  }

  function handleClearChat() {
    setMessages([]);
    if (user?.id) {
      localStorage.removeItem(`twiggy_chat_${user.id}`);
    }
  }

  function handleLogout() {
    localStorage.removeItem('twiggy_token');
    tokenRef.current = '';
    setToken('');
    setUser(null);
    setMessages([]);
    setCart(null);
    setOrders([]);
    setEmail('');
    setPassword('');
    setConfirmPassword('');
    setAuthError('');
    setAuthMode('login');
    setShowAuthModal(true);
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError('');
    if (authMode === 'signup' && password !== confirmPassword) {
      setAuthError('Passwords do not match.');
      return;
    }
    const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/signup';
    const resolvedSignupCoords =
      authMode === 'signup'
        ? signupCoords ?? (await geocodeAddress(signupAddress.trim(), signupCity))
        : null;
    const body =
      authMode === 'login'
        ? { email, password }
        : {
            email,
            password,
            name: signupName || 'Twiggy User',
            city: signupCity,
            address: signupAddress,
            ...(resolvedSignupCoords
              ? { lat: resolvedSignupCoords.lat, lng: resolvedSignupCoords.lng }
              : {}),
            diet: signupDiet,
            allergens: signupAllergens
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
            defaultBudget: Number(signupBudget) || 500,
          };
    const res = await fetch(`${API_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      setAuthError(`API returned non-JSON (${res.status}). Check NEXT_PUBLIC_API_URL.`);
      return;
    }
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.message || 'Authentication failed');
      return;
    }
    applyAuthenticatedSession(data.token, data.user);
  }

  async function updateCartQty(dishId: string, quantity: number) {
    if (!token) return;
    const res = await fetch(`${API_URL}/api/cart/items/${dishId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ quantity }),
    });
    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      setAuthError(`API returned non-JSON (${res.status}). Check NEXT_PUBLIC_API_URL.`);
      return;
    }
    const data = await res.json();
      setCart(data.cart);
    }
  }

  async function clearUserCart() {
    if (!token) return;
    const res = await fetch(`${API_URL}/api/cart`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      setAuthError(`API returned non-JSON (${res.status}). Check NEXT_PUBLIC_API_URL.`);
      return;
    }
    const data = await res.json();
      setCart(data.cart);
    }
  }

  async function handleCancelOrder(orderId: string) {
    if (!token) return;
    await fetch(`${API_URL}/api/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    refreshCartAndOrders();
  }

  function toggleVoiceInput() {
    if (typeof window === 'undefined') return;
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => any }).webkitSpeechRecognition;

    if (!SpeechRec) {
      alert('Voice input requires Chrome or Edge Web Speech API.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    setIsListening(true);

    recognition.onresult = (event: any) => {
      const transcript = event.results[0][0].transcript;
      setInput(transcript);
      setIsListening(false);
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    recognition.start();
  }

  const starterPrompts = [
    {
      text: 'Order something spicy under ₹300 that arrives in 30 minutes',
      tag: 'Fast & Spicy',
      Icon: Flame,
    },
    {
      text: 'Bhai kuch light aur tasty bhejo ₹350 ke andar',
      tag: 'Hinglish',
      Icon: Sparkles,
    },
    {
      text: 'What do you suggest for this weather right now?',
      tag: 'Weather Pick',
      Icon: CloudSun,
    },
    {
      text: 'Show my usual or best-rated options nearby',
      tag: 'Your Usual',
      Icon: History,
    },
  ];

  return (
    <div className="flex h-screen flex-col text-gray-100">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-white/[0.08] bg-[#0e121b]/90 px-5 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <TwiggyLogo className="h-9 w-9 shadow-lg shadow-orange-500/20" />
          <div>
            <h1 className="text-base font-bold tracking-tight text-white">
              Twiggy <span className="text-[#ff6b2b]">Genie</span>
            </h1>
            <p className="text-xs text-gray-400">Your smart food ordering assistant</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Mobile Cart/Orders switcher */}
          <button
            type="button"
            onClick={() => setMobileTab((t) => (t === 'chat' ? 'sidebar' : 'chat'))}
            className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#161b29] px-2.5 py-1.5 text-xs font-medium text-gray-200 lg:hidden"
          >
            <ShoppingBag className="h-3.5 w-3.5 text-[#ff6b2b]" />
            <span>
              {mobileTab === 'chat'
                ? `Cart${cart?.itemCount ? ` (${cart.itemCount})` : ''}`
                : 'Back to Chat'}
            </span>
          </button>

          {user && (
            <button
              type="button"
              onClick={openEditProfile}
              title="View or edit your profile & preferences"
              className="hidden items-center gap-2 rounded-full border border-white/[0.08] bg-[#151a27] py-1 pl-1.5 pr-3 text-xs transition hover:border-orange-500/50 md:flex"
            >
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-orange-500/20 text-[11px] font-semibold text-orange-300">
                {user.name.charAt(0).toUpperCase()}
              </span>
              <span className="font-medium text-white">{user.name}</span>
            </button>
          )}

          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              title="Clear Chat History"
              className="rounded-lg border border-white/[0.08] bg-[#151a27] px-2.5 py-1.5 text-xs text-gray-300 transition hover:border-rose-500/40 hover:text-white"
            >
              Clear Chat
            </button>
          )}

          <button
            onClick={() => setTtsEnabled((v) => !v)}
            title={ttsEnabled ? 'Voice Reply On' : 'Voice Reply Off'}
            className={`rounded-lg border p-2 transition ${
              ttsEnabled
                ? 'border-orange-500/50 bg-orange-500/15 text-orange-300'
                : 'border-white/[0.08] bg-[#151a27] text-gray-300 hover:border-orange-500/40 hover:text-white'
            }`}
          >
            {ttsEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          </button>

          {user ? (
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#151a27] px-3 py-1.5 text-xs font-medium text-gray-200 transition hover:border-rose-500/40 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Log Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowAuthModal(true)}
              className="flex items-center gap-1.5 rounded-lg bg-[#ff5200] px-3 py-1.5 text-xs font-medium text-white shadow-sm shadow-orange-500/25 transition hover:bg-[#e64a00]"
            >
              <LogIn className="h-3.5 w-3.5" />
              Log In
            </button>
          )}
        </div>
      </header>

      {/* Main Layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Chat Column */}
        <main className={`${mobileTab === 'chat' ? 'flex' : 'hidden'} flex-1 flex-col overflow-hidden lg:flex`}>
          <div
            className={`flex-1 overflow-y-auto p-5 ${
              messages.length === 0 ? 'flex flex-col justify-center' : 'space-y-4'
            }`}
          >
            {messages.length === 0 && (
              <div className="mx-auto w-full max-w-2xl rounded-2xl border border-white/[0.08] bg-[#111520]/90 p-6 text-center shadow-2xl shadow-black/30">
                <div className="mx-auto mb-2.5 flex justify-center">
                  <TwiggyLogo className="h-11 w-11 shadow-lg shadow-orange-500/25" />
                </div>
                <h2 className="text-lg font-semibold tracking-tight text-white">Hi, I&apos;m Genie!</h2>
                <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-gray-400">
                  Ask in English or Hinglish. I respect your diet, filter out your allergens, and always show an order
                  preview before placing it.
                </p>
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {starterPrompts.map(({ text, tag, Icon }) => (
                    <button
                      key={text}
                      disabled={!token}
                      onClick={() => sendMessage({ text })}
                      className="group rounded-xl border border-white/[0.08] bg-[#161b29] p-3 text-left transition hover:-translate-y-0.5 hover:border-orange-500/50 hover:bg-[#1a2030] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0"
                    >
                      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-[#ff7a33]">
                        <Icon className="h-3.5 w-3.5" />
                        <span>{tag}</span>
                      </div>
                      <div className="text-xs leading-relaxed text-gray-300 group-hover:text-white">{text}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex items-start gap-2.5 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {m.role !== 'user' && (
                  <div className="mt-1 hidden h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-orange-500/15 text-[#ff6b2b] sm:flex">
                    <Bot className="h-4 w-4" />
                  </div>
                )}
                <div
                  className={`max-w-2xl rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-gradient-to-br from-[#ff5200] to-[#ff7a18] text-white shadow-md shadow-orange-500/20'
                      : 'min-w-[290px] sm:min-w-[380px] border border-white/[0.08] bg-[#111520] text-gray-100 shadow-lg shadow-black/20'
                  }`}
                >
                  {/* Visible MCP Tool-Call Trace (G1) */}
                  {m.parts
                    ?.filter((p) => p.type.startsWith('tool-') || p.type === 'dynamic-tool')
                    .map((part, idx) => {
                      const p = part as unknown as {
                        type: string;
                        toolCallId?: string;
                        toolName?: string;
                        input?: unknown;
                        output?: unknown;
                        state?: string;
                      };
                      const callId = p.toolCallId || `${m.id}-${idx}`;
                      const name = p.toolName || p.type.replace(/^tool-/, '');
                      const isDone = p.state === 'output-available';
                      const isOpen = expandedTools[callId];
                      const label = formatToolLabel(
                        name,
                        p.input as Record<string, unknown> | undefined,
                        p.output as Record<string, unknown> | undefined,
                        isDone
                      );
                      return (
                        <div
                          key={callId}
                          className="mb-2 rounded-lg border border-[#263044] bg-[#0e121b] text-xs"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTools((prev) => ({
                                ...prev,
                                [callId]: !prev[callId],
                              }))
                            }
                            className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-gray-300 hover:text-white"
                          >
                            <span className="flex items-center gap-2 text-[11px]">
                              <Wrench className="h-3 w-3 shrink-0 text-orange-400" />
                              <span className="font-medium text-gray-200">{label}</span>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                                  isDone
                                    ? 'bg-emerald-500/15 text-emerald-400'
                                    : 'bg-amber-500/15 text-amber-300'
                                }`}
                              >
                                {isDone ? 'done' : 'working'}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1 text-[10px] text-gray-500">
                              <span>{isOpen ? 'Hide' : 'Details'}</span>
                              {isOpen ? (
                                <ChevronDown className="h-3 w-3" />
                              ) : (
                                <ChevronRight className="h-3 w-3" />
                              )}
                            </span>
                          </button>
                          {isOpen && (
                            <div className="border-t border-[#263044] p-2 font-mono text-[11px] text-gray-400">
                              <div className="mb-1 text-gray-300">
                                {name}({JSON.stringify(p.input)})
                              </div>
                              {p.output !== undefined && (
                                <pre className="max-h-36 overflow-auto whitespace-pre-wrap text-[10px] text-emerald-300/90">
                                  {JSON.stringify(p.output, null, 2)}
                                </pre>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                  <div className="space-y-2 [&>ol]:list-decimal [&>ol]:pl-5 [&>p]:leading-relaxed [&>ul]:list-disc [&>ul]:pl-5 [&_code]:rounded [&_code]:bg-[#1e2638] [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_strong]:font-semibold [&_strong]:text-white">
                    <ReactMarkdown>
                      {m.parts
                        ?.filter((p): p is { type: 'text'; text: string } => p.type === 'text')
                        .map((p) => p.text)
                        .join('')}
                    </ReactMarkdown>
                  </div>
                </div>
              </div>
            ))}
            <div ref={chatEndRef} />
          </div>

          {/* Input Bar */}
          <form
            onSubmit={handleSubmit}
            className="border-t border-[#232a3b] bg-[#10141f] p-4"
          >
            <div className="mx-auto flex max-w-3xl items-center gap-2">
              <button
                type="button"
                disabled={!token}
                onClick={toggleVoiceInput}
                title="Voice Input (Speech-to-Text)"
                className={`rounded-xl border p-2.5 transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  isListening
                    ? 'border-rose-500 bg-rose-500/20 text-rose-400'
                    : 'border-[#232a3b] bg-[#161b29] text-gray-300 hover:text-white'
                }`}
              >
                {isListening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>

              <input
                value={input}
                disabled={!token}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  token
                    ? "Ask Genie what you'd like to eat (English or Hinglish)..."
                    : 'Please log in or sign up to start ordering...'
                }
                className="flex-1 rounded-xl border border-[#232a3b] bg-[#161b29] px-4 py-2.5 text-sm text-white placeholder-gray-500 focus:border-orange-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />

              <button
                type="submit"
                disabled={isLoading || !input.trim() || !token}
                className="flex items-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-orange-600 disabled:opacity-50"
              >
                <Send className="h-4 w-4" />
                {isLoading ? 'Thinking...' : 'Send'}
              </button>
            </div>
          </form>
        </main>

        {/* Right Sidebar: Live Cart & Live Order Tracker */}
        <aside
          className={`${
            mobileTab === 'sidebar' ? 'flex w-full' : 'hidden'
          } flex-col gap-4 overflow-y-auto border-l border-white/[0.08] bg-[#0d1018] p-4 lg:flex lg:w-96`}
        >
          {/* Live Cart Panel */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111520] p-4 shadow-lg shadow-black/20">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-[#ff6b2b]" />
                <h2 className="text-sm font-semibold text-white">Your Cart</h2>
                {cart && cart.itemCount > 0 && (
                  <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[10px] font-medium text-orange-300">
                    {cart.itemCount} {cart.itemCount === 1 ? 'item' : 'items'}
                  </span>
                )}
              </div>
              {cart && cart.items.length > 0 && (
                <button
                  onClick={clearUserCart}
                  className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-gray-400 transition hover:bg-rose-500/10 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
            </div>

            {!token ? (
              <div className="rounded-xl border border-dashed border-white/[0.08] py-5 text-center text-xs text-gray-500">
                Please log in or sign up to view your cart.
              </div>
            ) : !cart || cart.items.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.08] py-5 text-center text-xs text-gray-500">
                Your cart is empty. Ask Genie to find a dish!
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-lg bg-[#161b29] px-2.5 py-1.5 text-xs">
                  <span className="font-medium text-orange-300">{cart.restaurant?.name}</span>
                  <span className="flex items-center gap-1 text-gray-300">
                    <Clock className="h-3 w-3 text-[#ff6b2b]" /> ~{cart.etaMinutes} min
                  </span>
                </div>

                <div className="space-y-2">
                  {cart.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between rounded-xl border border-white/[0.05] bg-[#161b29] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1 pr-2">
                        <div className="truncate font-medium text-white">{item.name}</div>
                        <div className="text-[11px] text-gray-400">
                          ₹{item.unitPrice} × {item.quantity} = <span className="text-gray-200">₹{item.lineTotal}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => updateCartQty(item.dishId, item.quantity - 1)}
                          className="h-6 w-6 rounded-md border border-white/[0.08] bg-[#1f2638] text-gray-200 transition hover:border-orange-500/50 hover:bg-[#ff5200] hover:text-white"
                        >
                          -
                        </button>
                        <span className="w-4 text-center font-semibold text-white">{item.quantity}</span>
                        <button
                          onClick={() => updateCartQty(item.dishId, item.quantity + 1)}
                          className="h-6 w-6 rounded-md border border-white/[0.08] bg-[#1f2638] text-gray-200 transition hover:border-orange-500/50 hover:bg-[#ff5200] hover:text-white"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {cart.exceedsBudget && !cart.requiresHighValueConfirmation && user && (
                  <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                    Above your default ₹{user.defaultBudget} budget
                  </div>
                )}

                {cart.requiresHighValueConfirmation && (
                  <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-300">
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                    Order exceeds ₹2,000 — you&apos;ll be asked to confirm twice before placing.
                  </div>
                )}

                <div className="flex items-center justify-between border-t border-white/[0.08] pt-2.5 text-sm font-semibold text-white">
                  <span>Total</span>
                  <span className="text-[#ff7a33]">₹{cart.totalAmount}</span>
                </div>
              </div>
            )}
          </section>

          {/* Live Order Tracker (G3 SSE) */}
          <section className="rounded-2xl border border-white/[0.08] bg-[#111520] p-4 shadow-lg shadow-black/20">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-white">Live Orders</h2>
              </div>
              {orders.length > 0 && (
                <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-medium text-gray-300">
                  {orders.length}
                </span>
              )}
            </div>

            {!token ? (
              <div className="rounded-xl border border-dashed border-white/[0.08] py-5 text-center text-xs text-gray-500">
                Please log in or sign up to track your orders.
              </div>
            ) : orders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.08] py-5 text-center text-xs text-gray-500">
                No orders placed yet.
              </div>
            ) : (
              <div className="space-y-3">
                {orders.slice(0, 4).map((ord) => {
                  const stepIdx = ORDER_STEPS.indexOf(ord.status);
                  const isCancelled = ord.status === 'CANCELLED';
                  const itemsSummary = ord.items?.map((i) => `${i.quantity}× ${i.name}`).join(', ');
                  return (
                    <div
                      key={ord.orderId}
                      className="rounded-xl border border-white/[0.06] bg-[#161b29] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-white">{ord.orderId}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isCancelled
                              ? 'bg-rose-500/20 text-rose-300'
                              : ord.status === 'DELIVERED'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : 'bg-orange-500/20 text-orange-300'
                          }`}
                        >
                          {ord.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <div className="mt-1 font-medium text-gray-200">
                        {ord.restaurantName ?? ord.restaurantId} • ₹{ord.totalAmount}
                      </div>
                      {itemsSummary && (
                        <div className="mt-0.5 truncate text-[11px] text-gray-400" title={itemsSummary}>
                          {itemsSummary}
                        </div>
                      )}

                      {!isCancelled && (
                        <div className="mt-2.5">
                          <div className="flex gap-1">
                            {ORDER_STEPS.map((s, idx) => (
                              <div
                                key={s}
                                title={s.replace(/_/g, ' ')}
                                className={`h-1.5 flex-1 rounded-full transition-colors ${
                                  idx <= stepIdx ? 'bg-emerald-400' : 'bg-[#2a3347]'
                                }`}
                              />
                            ))}
                          </div>
                          <div className="mt-1 flex justify-between text-[9px] text-gray-500">
                            <span>Placed</span>
                            <span>Preparing</span>
                            <span>Delivered</span>
                          </div>
                        </div>
                      )}

                      {['PLACED', 'ACCEPTED'].includes(ord.status) && (
                        <button
                          onClick={() => handleCancelOrder(ord.orderId)}
                          className="mt-2.5 flex items-center gap-1 text-[11px] text-rose-400 hover:text-rose-300"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Cancel Order
                        </button>
                      )}
                      {ord.status === 'DELIVERED' && (
                        <div className="mt-2 flex items-center gap-1 text-[11px] text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Delivered!
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* Auth Modal */}
      {showAuthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleAuthSubmit}
            className={`w-full space-y-3 rounded-2xl border border-[#232a3b] bg-[#131722] p-5 ${
              authMode === 'signup' ? 'max-w-xl' : 'max-w-md'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">
                {authMode === 'login' ? 'Log In to Twiggy' : 'Create Twiggy Account'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                className="text-xs text-gray-400 hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setAuthMode('login')}
                className={`flex-1 rounded-lg py-1.5 ${
                  authMode === 'login' ? 'bg-orange-500 text-white' : 'bg-[#1b2233] text-gray-300'
                }`}
              >
                Login
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('signup')}
                className={`flex-1 rounded-lg py-1.5 ${
                  authMode === 'signup' ? 'bg-orange-500 text-white' : 'bg-[#1b2233] text-gray-300'
                }`}
              >
                Sign Up
              </button>
            </div>

            <div className={authMode === 'signup' ? 'grid grid-cols-1 gap-3 sm:grid-cols-2' : 'space-y-3'}>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-300">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                />
              </div>
              {authMode === 'signup' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-300">Full Name</label>
                  <input
                    value={signupName}
                    onChange={(e) => setSignupName(e.target.value)}
                    placeholder="e.g. Ananya Sharma"
                    required
                    className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-300">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    required
                    className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 pr-10 text-sm text-white"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    title={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              {authMode === 'signup' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-gray-300">Confirm Password</label>
                  <div className="relative">
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      required
                      className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 pr-10 text-sm text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      title={showConfirmPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white"
                    >
                      {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {authMode === 'signup' && (
              <>
                <div className="relative">
                  <div className="mb-1 flex items-center justify-between">
                    <label className="block text-xs font-medium text-gray-300">Delivery Address</label>
                    <button
                      type="button"
                      disabled={locating}
                      onClick={() => detectLiveLocation('signup')}
                      className="flex items-center gap-1 text-[11px] font-medium text-orange-400 hover:text-orange-300 disabled:opacity-50"
                    >
                      <LocateFixed className="h-3 w-3" />
                      {locating ? 'Locating...' : 'Use Live Location'}
                    </button>
                  </div>
                  <input
                    value={signupAddress}
                    onFocus={() => setActiveAddressField('signup')}
                    onChange={(e) => {
                      setActiveAddressField('signup');
                      setSignupAddress(e.target.value);
                      setSignupCoords(null);
                    }}
                    placeholder="e.g. 12th Main, Indiranagar"
                    required
                    className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                  />
                  {activeAddressField === 'signup' && addressSuggestions.length > 0 && (
                    <div className="absolute z-20 mt-1 w-full rounded-lg border border-[#2b3449] bg-[#161b29] shadow-xl">
                      {addressSuggestions.map((s, idx) => (
                        <button
                          key={`${s.lat}-${s.lng}-${idx}`}
                          type="button"
                          onClick={() => {
                            setSignupAddress(s.label);
                            setSignupCoords({ lat: s.lat, lng: s.lng });
                            setAddressSuggestions([]);
                            setActiveAddressField(null);
                          }}
                          className="block w-full truncate border-b border-[#232a3b] px-3 py-2 text-left text-xs text-gray-200 last:border-b-0 hover:bg-[#1f2638]"
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="mt-1 text-[11px] text-gray-500">
                    Use Live Location or pick a suggested area for accurate delivery ETA; otherwise city centre is used.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-300">City</label>
                    <select
                      value={signupCity}
                      onChange={(e) => setSignupCity(e.target.value)}
                      className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                    >
                      {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'].map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-300">Dietary Preference</label>
                    <select
                      value={signupDiet}
                      onChange={(e) => setSignupDiet(e.target.value as any)}
                      className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                    >
                      <option value="veg">Veg</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-300">Allergens</label>
                    <input
                      value={signupAllergens}
                      onChange={(e) => setSignupAllergens(e.target.value)}
                      placeholder="e.g. peanut, dairy"
                      className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-gray-300">Default Budget (₹)</label>
                    <input
                      type="number"
                      min={50}
                      value={signupBudget}
                      onChange={(e) => setSignupBudget(e.target.value)}
                      placeholder="500"
                      className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>
              </>
            )}

            {authError && <p className="text-xs text-rose-400">{authError}</p>}

            <button
              type="submit"
              className="w-full rounded-lg bg-orange-500 py-2 text-sm font-medium text-white hover:bg-orange-600"
            >
              {authMode === 'login' ? 'Log In' : 'Create Account'}
            </button>
          </form>
        </div>
      )}

      {/* Edit Profile Modal */}
      {showProfileModal && user && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form
            onSubmit={handleProfileSave}
            className="max-h-[90vh] w-full max-w-md space-y-2.5 overflow-y-auto rounded-2xl border border-[#232a3b] bg-[#131722] p-5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Edit Profile & Preferences</h3>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="text-xs text-gray-400 hover:text-white"
              >
                Close
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-gray-300">Full Name</label>
              <input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
                className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="relative">
              <div className="mb-1 flex items-center justify-between">
                <label className="block text-xs font-medium text-gray-300">Delivery Address</label>
                <button
                  type="button"
                  disabled={locating}
                  onClick={() => detectLiveLocation('edit')}
                  className="flex items-center gap-1 text-[11px] font-medium text-orange-400 hover:text-orange-300 disabled:opacity-50"
                >
                  <LocateFixed className="h-3 w-3" />
                  {locating ? 'Locating...' : 'Use Live Location'}
                </button>
              </div>
              <input
                value={editAddress}
                onFocus={() => setActiveAddressField('edit')}
                onChange={(e) => {
                  setActiveAddressField('edit');
                  setEditAddress(e.target.value);
                  setEditCoords(null);
                }}
                required
                className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
              />
              {activeAddressField === 'edit' && addressSuggestions.length > 0 && (
                <div className="absolute z-20 mt-1 w-full rounded-lg border border-[#2b3449] bg-[#161b29] shadow-xl">
                  {addressSuggestions.map((s, idx) => (
                    <button
                      key={`${s.lat}-${s.lng}-${idx}`}
                      type="button"
                      onClick={() => {
                        setEditAddress(s.label);
                        setEditCoords({ lat: s.lat, lng: s.lng });
                        setAddressSuggestions([]);
                        setActiveAddressField(null);
                      }}
                      className="block w-full truncate border-b border-[#232a3b] px-3 py-2 text-left text-xs text-gray-200 last:border-b-0 hover:bg-[#1f2638]"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
              <p className="mt-1 text-[11px] text-gray-500">
                Use Live Location or pick a suggested area for accurate delivery ETA; otherwise city centre is used.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-300">City</label>
                <select
                  value={editCity}
                  onChange={(e) => setEditCity(e.target.value)}
                  className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                >
                  {['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Pune', 'Chennai'].map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-300">Dietary Preference</label>
                <select
                  value={editDiet}
                  onChange={(e) => setEditDiet(e.target.value as any)}
                  className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                >
                  <option value="veg">Veg</option>
                  <option value="jain">Jain</option>
                  <option value="eggetarian">Eggetarian</option>
                  <option value="nonveg">Non-Veg</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-300">Allergens (comma-separated)</label>
                <input
                  value={editAllergens}
                  onChange={(e) => setEditAllergens(e.target.value)}
                  placeholder="e.g. peanut, dairy"
                  className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-gray-300">Default Budget (₹)</label>
                <input
                  type="number"
                  min={50}
                  value={editBudget}
                  onChange={(e) => setEditBudget(e.target.value)}
                  required
                  className="w-full rounded-lg border border-[#232a3b] bg-[#181e2c] px-3 py-2 text-sm text-white"
                />
              </div>
            </div>

            {profileError && <p className="text-xs text-rose-400">{profileError}</p>}

            <button
              type="submit"
              disabled={profileSaving}
              className="w-full rounded-lg bg-orange-500 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
            >
              {profileSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
