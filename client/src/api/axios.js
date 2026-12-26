import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || '/api',
  withCredentials: true,
  headers: {
    'X-Portal-Request': '1',
    'Content-Type': 'application/json',
  },
});

// Bind each write to the current HttpOnly cookie. Share simultaneous bootstrap requests.
let pending;
api.interceptors.request.use(async config => {
  if (['get', 'head', 'options'].includes(config.method)) return config;
  pending ??= api.get('/auth/csrf', { timeout: 10000 }).finally(() => { pending = null; });
  const { data } = await pending;
  config.headers.set('X-CSRF-Token', data.csrfToken);
  return config;
});

// The existing roster screens filter across the full list. Bound each API response.
api.getPages = async (path, config = {}) => {
  const data = [];
  for (let page = 1; ; page++) {
    const response = await api.get(path, { ...config, params: { ...config.params, page } });
    data.push(...response.data);
    if (response.data.length < 100) return { data };
  }
};

// Serialize cookie replacements across tabs so a slow renewal cannot undo logout.
export function sessionRequest(action) {
  return navigator.locks ? navigator.locks.request('academy-session', action) : action();
}

export default api;
