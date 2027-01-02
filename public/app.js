// DSSM frontend prototype (issue #14). Plain JavaScript against the REST API.
// Every element is built with h(), never innerHTML, so user text is always inert.
'use strict'

const REACTIONS = { Like: '👍', Love: '❤️', Dislike: '👎', Angry: '😠' }
const NATURES = ['Friend', 'Acquaintance', 'Mute', 'Block']

const state = {
  token: localStorage.getItem('dssm.token'),
  user: null,
  settings: null,
  unread: 0
}

const ALERT_POLL_MS = 30000

// ---------- helpers ----------

function h (tag, props, ...children) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value)
    else if (key === 'class') el.className = value
    else if (key in el && typeof value !== 'string') el[key] = value
    else el.setAttribute(key, value === true ? '' : value)
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue
    el.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return el
}

function toast (message) {
  const el = document.getElementById('toast')
  el.textContent = message
  el.classList.add('show')
  clearTimeout(toast.timer)
  toast.timer = setTimeout(() => el.classList.remove('show'), 3500)
}

async function api (method, path, body) {
  const res = await fetch(path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : null
  if (!res.ok) {
    if (res.status === 401 && state.token && path !== '/authentication') {
      signOut(data && data.message)
    }
    const error = new Error((data && data.message) || `Request failed (${res.status})`)
    error.status = res.status
    throw error
  }
  return data
}

/** Run an async action; show its error as a toast instead of throwing. */
const attempt = fn => async (...args) => {
  try { return await fn(...args) } catch (error) { toast(error.message) }
}

function relTime (iso) {
  const seconds = Math.round((Date.now() - new Date(iso)) / 1000)
  if (seconds < 60) return 'just now'
  const units = [['y', 31536000], ['mo', 2592000], ['d', 86400], ['h', 3600], ['m', 60]]
  for (const [unit, size] of units) {
    if (seconds >= size) return `${Math.floor(seconds / size)}${unit} ago`
  }
}

function timeLabel (iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return null
  return h('time', { datetime: date.toISOString(), title: date.toLocaleString() }, relTime(iso))
}

const fullName = u => `${u.FirstName} ${u.LastName}`
const userLink = u => h('a', { href: `#/u/${u.SystemUserId}`, class: 'who' }, fullName(u))
const formData = form => Object.fromEntries(new FormData(form).entries())
const field = (label, input, hint) => h('div', {}, h('label', {}, label, input), hint && h('div', { class: 'hint' }, hint))

function mount (...children) {
  const app = document.getElementById('app')
  app.replaceChildren(...children)
}

// ---------- session ----------

async function signIn (Email, Password) {
  const auth = await api('POST', '/authentication', { strategy: 'local', Email, Password })
  state.token = auth.accessToken
  state.user = auth.user
  localStorage.setItem('dssm.token', state.token)
}

function signOut (message) {
  state.token = null
  state.user = null
  localStorage.removeItem('dssm.token')
  if (message) toast(message)
  location.hash = ''
  boot()
}

async function boot () {
  const setup = await api('GET', '/setup')
  if (!setup.IsSetup) return renderSetup()
  state.settings = setup.settings
  document.title = state.settings.SiteName

  if (state.token && !state.user) {
    try {
      const sub = JSON.parse(atob(state.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub
      state.user = await api('GET', `/users/${sub}`)
    } catch (error) {
      state.token = null
      localStorage.removeItem('dssm.token')
    }
  }
  if (!state.user) return renderAuth()
  route()
}

// ---------- setup wizard ----------

const SETTING_FIELDS = [
  ['MaxPostsPerDay', 'Posts per person per day', 50],
  ['MaxRepliesPerDay', 'Replies per person per day', 200],
  ['MaxSharesPerDay', 'Shares per person per day', 50],
  ['MaxNewConnectionsPerDay', 'New connections per person per day', 50],
  ['MaxCharactersPerStatement', 'Characters per post', 500],
  ['UserStatementTTLDays', 'Delete posts after (days)', 0]
]

function settingsFieldset (values = {}) {
  return h('fieldset', {},
    h('legend', {}, 'House rules'),
    h('div', { class: 'grid2' },
      SETTING_FIELDS.map(([name, label, fallback]) => field(label,
        h('input', { name, type: 'number', min: name === 'MaxCharactersPerStatement' ? 1 : 0, value: values[name] ?? fallback, required: true })))),
    h('div', { class: 'hint' }, 'For the daily limits, 0 means no limit. For deleting posts, 0 keeps them forever.'),
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', name: 'RequireVerification', checked: Boolean(values.RequireVerification) }),
      'New members wait for an administrator to verify them'))
}

function readSettings (data) {
  const out = { SiteName: data.SiteName, SiteTagline: data.SiteTagline || null, RequireVerification: data.RequireVerification === 'on' }
  for (const [name] of SETTING_FIELDS) out[name] = Number(data[name])
  return out
}

function renderSetup () {
  document.title = 'Create your site'
  const form = h('form', {
    class: 'card',
    onsubmit: attempt(async event => {
      event.preventDefault()
      const data = formData(form)
      const { Username, FirstName, LastName, Email, Password, ...site } = data
      await api('POST', '/setup', { ...readSettings(site), Admin: { Username, FirstName, LastName, Email, Password } })
      await signIn(Email, Password)
      toast('Your site is ready.')
      boot()
    })
  },
  h('fieldset', {},
    h('legend', {}, 'Your site'),
    field('Name', h('input', { name: 'SiteName', required: true, maxlength: 80, placeholder: 'The Corner Cafe' })),
    field('Tagline', h('input', { name: 'SiteTagline', maxlength: 200, placeholder: 'Optional' }))),
  settingsFieldset(),
  h('fieldset', {},
    h('legend', {}, 'Your administrator account'),
    h('div', { class: 'grid2' },
      field('First name', h('input', { name: 'FirstName', required: true })),
      field('Last name', h('input', { name: 'LastName', required: true }))),
    field('Username', h('input', { name: 'Username', required: true, pattern: '[A-Za-z0-9_]{3,30}' }), 'Letters, numbers and underscores; 3 to 30 characters.'),
    field('Email', h('input', { name: 'Email', type: 'email', required: true })),
    field('Password', h('input', { name: 'Password', type: 'password', required: true, minlength: 8 }))),
  h('button', { class: 'primary', type: 'submit' }, 'Create site'))

  mount(h('div', { class: 'narrow' },
    h('div', { class: 'hero' }, h('h1', {}, 'Create your social site'), h('p', {}, 'Name it, set the rules, and make yourself its administrator.')),
    form))
}

// ---------- sign in / sign up ----------

function renderAuth (mode = 'signin') {
  const signup = mode === 'signup'
  const form = h('form', {
    class: 'card',
    onsubmit: attempt(async event => {
      event.preventDefault()
      const data = formData(form)
      if (signup) await api('POST', '/users', data)
      await signIn(data.Email, data.Password)
      route()
    })
  },
  signup && h('div', { class: 'grid2' },
    field('First name', h('input', { name: 'FirstName', required: true })),
    field('Last name', h('input', { name: 'LastName', required: true }))),
  signup && field('Username', h('input', { name: 'Username', required: true, pattern: '[A-Za-z0-9_]{3,30}' }), 'Letters, numbers and underscores; 3 to 30 characters.'),
  field('Email', h('input', { name: 'Email', type: 'email', required: true, autocomplete: 'email' })),
  field('Password', h('input', { name: 'Password', type: 'password', required: true, minlength: signup ? 8 : undefined, autocomplete: signup ? 'new-password' : 'current-password' })),
  h('div', { class: 'spread', style: 'margin-top:14px' },
    h('button', { class: 'primary', type: 'submit' }, signup ? 'Create account' : 'Sign in'),
    h('button', { class: 'link', type: 'button', onclick: () => renderAuth(signup ? 'signin' : 'signup') },
      signup ? 'I already have an account' : 'Create an account')))

  mount(h('div', { class: 'narrow' },
    h('div', { class: 'hero' }, h('h1', {}, state.settings.SiteName), state.settings.SiteTagline && h('p', {}, state.settings.SiteTagline)),
    form))
}

// ---------- forced password change (after an admin reset) ----------

function renderForcedPasswordChange () {
  const me = state.user
  const form = h('form', {
    class: 'card',
    onsubmit: attempt(async event => {
      event.preventDefault()
      const { Password, Confirm } = formData(form)
      if (Password !== Confirm) return toast("The two passwords don't match.")
      await api('PATCH', `/users/${me.SystemUserId}`, { Password })
      // Changing the password ends every session, this one included.
      await signIn(me.Email, Password)
      toast('Password changed.')
      route()
    })
  },
  h('p', {}, 'An administrator reset your password. Choose a new one to continue.'),
  field('New password', h('input', { name: 'Password', type: 'password', required: true, minlength: 8, autocomplete: 'new-password', autofocus: true })),
  field('Type it again', h('input', { name: 'Confirm', type: 'password', required: true, minlength: 8, autocomplete: 'new-password' })),
  h('div', { class: 'spread', style: 'margin-top:14px' },
    h('button', { class: 'primary', type: 'submit' }, 'Save password'),
    h('button', { class: 'link', type: 'button', onclick: () => signOut() }, 'Sign out')))

  mount(h('div', { class: 'narrow' },
    h('div', { class: 'hero' }, h('h1', {}, 'Choose a new password'), h('p', {}, `Signed in as ${me.Email}`)),
    form))
}

// ---------- layout and routing ----------

function layout (active, ...content) {
  const link = (href, label, key) => h('a', { href, class: active === key ? 'active' : '' }, label)
  const me = state.user
  const banner = {
    Unverified: 'Your account is waiting for an administrator to verify it. You can read, but not post yet.',
    Limited: 'Your account is limited to reading for now.'
  }[me.Status]
  mount(
    h('header', { class: 'top' }, h('div', { class: 'inner' },
      h('a', { href: '#/', class: 'brand' }, state.settings.SiteName),
      h('nav', {},
        link('#/', 'Home', 'home'),
        link('#/people', 'People', 'people'),
        link('#/alerts', ['Alerts', h('span', { class: 'count', id: 'alert-count', hidden: !state.unread }, state.unread)], 'alerts'),
        link(`#/u/${me.SystemUserId}`, 'Profile', 'me'),
        me.IsAdmin && link('#/admin', 'Admin', 'admin'),
        h('button', { class: 'link', style: 'margin-left:8px', onclick: () => signOut() }, 'Sign out')))),
    h('main', {}, banner && h('div', { class: 'banner' }, banner), ...content))
}

function route () {
  if (!state.user) return boot()
  if (state.user.MustChangePassword) return renderForcedPasswordChange()
  const [, page, id] = location.hash.replace(/^#\/?/, '').match(/^([^/?]*)\/?([^?]*)/) || []
  const view = {
    '': renderHome,
    people: renderPeople,
    u: () => renderProfile(Number(id)),
    s: () => renderThread(Number(id)),
    alerts: renderAlerts,
    admin: renderAdmin
  }[page] || renderHome
  attempt(view)()
  if (page !== 'alerts') refreshUnread()
}

window.addEventListener('hashchange', route)

// ---------- alerts ----------

function showUnread (count) {
  state.unread = count
  const badge = document.getElementById('alert-count')
  if (badge) {
    badge.textContent = count
    badge.hidden = !count
  }
  if (state.settings) document.title = `${count ? `(${count}) ` : ''}${state.settings.SiteName}`
}

async function refreshUnread () {
  if (!state.user || state.user.MustChangePassword || document.visibilityState !== 'visible') return
  try {
    showUnread((await api('GET', '/alerts?limit=0')).unreadCount)
  } catch (error) {
    // A failed check is not worth interrupting anyone; the next one will try again.
  }
}

setInterval(refreshUnread, ALERT_POLL_MS)
document.addEventListener('visibilitychange', refreshUnread)

function alertText (alert) {
  const who = userLink(alert.actor)
  const quote = alert.statement && h('span', { class: 'excerpt' }, `“${alert.statement.Excerpt}”`)
  switch (alert.Type) {
    case 'Reply': return [who, ' replied: ', quote]
    case 'Reaction': return [who, ` reacted ${REACTIONS[alert.Reaction] || ''} to `, quote]
    case 'Connection': return [who, ` added you as ${alert.Nature === 'Friend' ? 'a friend' : 'an acquaintance'}.`]
    default: return [who]
  }
}

function alertTarget (alert) {
  if (alert.Type === 'Connection') return `#/u/${alert.actor.SystemUserId}`
  return `#/s/${alert.statement.ThreadStatementId}`
}

function alertItem (alert) {
  return h('div', {
    class: `alert${alert.IsRead ? '' : ' unread'}`,
    onclick: event => { if (!event.target.closest('a')) location.hash = alertTarget(alert) }
  },
  h('div', {}, alertText(alert)),
  h('a', { href: alertTarget(alert), class: 'time' }, timeLabel(alert.created_at)))
}

async function renderAlerts () {
  const list = h('div', {})
  const more = h('button', { style: 'display:none;margin:12px auto 0', onclick: () => load() }, 'Load more')
  let before = null

  const load = attempt(async () => {
    const page = await api('GET', `/alerts?limit=20${before ? `&before=${before}` : ''}`)
    list.append(...page.data.map(alertItem))
    if (!list.children.length) list.append(h('p', { class: 'empty' }, 'Nothing yet. Replies, reactions and new connections show up here.'))
    before = page.nextBefore
    more.style.display = before ? 'block' : 'none'
    // Opening this page counts as seeing them; the new ones stay highlighted until you leave.
    if (page.unreadCount) showUnread((await api('PATCH', '/alerts', { IsRead: true })).unreadCount)
  })

  layout('alerts', h('div', { class: 'card' }, h('h2', {}, 'Alerts'), list, more))
  await load()
}

// ---------- statements ----------

function composer ({ replyTo, placeholder = "What's happening?", onPosted }) {
  const max = state.settings.MaxCharactersPerStatement
  const counter = h('span', { class: 'counter' }, `0 / ${max}`)
  const textarea = h('textarea', {
    placeholder,
    oninput: () => {
      const n = [...textarea.value.trim()].length
      counter.textContent = `${n} / ${max}`
      counter.classList.toggle('over', n > max)
      button.disabled = n === 0 || n > max
    }
  })
  const button = h('button', { class: 'primary', type: 'submit', disabled: true }, replyTo ? 'Reply' : 'Post')
  const form = h('form', {
    class: 'card composer',
    onsubmit: attempt(async event => {
      event.preventDefault()
      const post = await api('POST', '/statements', { Statement: textarea.value, ...(replyTo ? { ReplyToStatementId: replyTo } : {}) })
      textarea.value = ''
      textarea.dispatchEvent(new Event('input'))
      onPosted(post)
    })
  }, textarea, h('div', { class: 'spread' }, counter, button))
  return form
}

function statementCard (s, { sharedBy, focus } = {}) {
  const me = state.user
  let card
  const swap = updated => card.replaceWith(statementCard(updated, { sharedBy, focus }))

  const react = attempt(async reaction => {
    swap(s.MyReaction === reaction
      ? await api('DELETE', `/reactions/${s.UserStatementId}`)
      : await api('POST', '/reactions', { UserStatementId: s.UserStatementId, Reaction: reaction }))
  })
  const share = attempt(async () => {
    if (s.MyShareId) {
      swap(await api('DELETE', `/shares/${s.MyShareId}`))
      toast('Share removed.')
    } else {
      swap((await api('POST', '/shares', { UserStatementId: s.UserStatementId })).statement)
      toast('Shared with your connections.')
    }
  })
  const remove = attempt(async () => {
    if (!confirm('Delete this post?')) return
    swap(await api('DELETE', `/statements/${s.UserStatementId}`))
  })

  const threadId = s.OriginalStatementId || s.UserStatementId
  card = h('article', { class: `card${focus ? ' focus' : ''}` },
    sharedBy && h('div', { class: 'shared-by' }, '🔁 ', userLink(sharedBy), ' shared'),
    h('div', { class: 'row' },
      userLink(s.author),
      h('span', { class: 'handle' }, `@${s.author.Username}`),
      h('span', { class: 'time' }, '· ', h('a', { href: `#/s/${s.UserStatementId}`, class: 'time' }, timeLabel(s.created_at)))),
    s.ReplyToUsername && h('div', { class: 'meta' }, 'Replying to ', h('a', { href: `#/s/${threadId}` }, `@${s.ReplyToUsername}`)),
    s.IsDeleted
      ? h('p', { class: 'body deleted' }, 'This post was deleted.')
      : h('p', { class: 'body' }, s.Statement),
    !s.IsDeleted && h('div', { class: 'actions' },
      !s.OriginalStatementId && h('button', { onclick: () => { location.hash = `#/s/${s.UserStatementId}` } }, `💬 ${s.ReplyCount}`),
      h('button', { class: s.MyShareId ? 'on' : '', onclick: share, title: s.MyShareId ? 'Remove your share' : 'Share' }, `🔁 ${s.ShareCount}`),
      Object.entries(REACTIONS).map(([name, emoji]) => h('button', {
        class: s.MyReaction === name ? 'on' : '', title: name, onclick: () => react(name)
      }, emoji, s.Reactions[name] ? ` ${s.Reactions[name]}` : '')),
      (s.author.SystemUserId === me.SystemUserId || me.IsAdmin) &&
        h('button', { class: 'danger', onclick: remove, style: 'margin-left:auto' }, 'Delete')))
  return card
}

const postCard = post => statementCard(post.statement, { sharedBy: post.Nature === 'Share' ? post.poster : null })

/** A list of feed items with a "Load more" button. */
function feedList (query, emptyText) {
  const list = h('div', {}, h('p', { class: 'loading' }, 'Loading…'))
  const more = h('button', { style: 'display:none;margin:0 auto', onclick: () => load() }, 'Load more')
  let before = null
  const load = attempt(async () => {
    const params = new URLSearchParams(query)
    if (before) params.set('before', before)
    const page = await api('GET', `/feed?${params}`)
    if (!before) list.replaceChildren()
    list.append(...page.data.map(postCard))
    if (!list.children.length) list.append(h('p', { class: 'empty' }, emptyText))
    before = page.nextBefore
    more.style.display = before ? 'block' : 'none'
  })
  load()
  return { el: h('div', {}, list, more), prepend: post => { list.querySelector('.empty')?.remove(); list.prepend(postCard(post)) } }
}

// ---------- pages ----------

function renderHome () {
  const scope = sessionStorage.getItem('dssm.scope') || 'connections'
  const feed = feedList({ scope }, scope === 'connections'
    ? 'Nothing here yet. Find people to connect with, or look at Everyone.'
    : 'No one has posted yet. Be the first.')
  const tab = (key, label) => h('button', {
    class: scope === key ? 'on' : '',
    onclick: () => { sessionStorage.setItem('dssm.scope', key); renderHome() }
  }, label)
  layout('home',
    composer({ onPosted: post => feed.prepend(post) }),
    h('div', { class: 'tabs' }, tab('connections', 'Your connections'), tab('everyone', 'Everyone')),
    feed.el)
}

async function renderThread (id) {
  const thread = await api('GET', `/statements/${id}`)
  const replies = h('div', { class: 'thread-replies' },
    thread.replies.map(r => statementCard(r, { focus: r.UserStatementId === id })))
  layout('home',
    h('p', {}, h('a', { href: '#/' }, '← Back')),
    statementCard(thread.statement, { focus: thread.statement.UserStatementId === id }),
    replies,
    !thread.statement.IsDeleted && h('div', { class: 'thread-replies' }, composer({
      replyTo: thread.statement.UserStatementId,
      placeholder: `Reply to @${thread.statement.author.Username}`,
      onPosted: post => replies.append(statementCard(post.statement))
    })))
}

function personRow (user, extra) {
  return h('div', { class: 'person' },
    h('div', {}, userLink(user), ' ', h('span', { class: 'handle' }, `@${user.Username}`)),
    extra)
}

async function renderPeople () {
  const q = new URLSearchParams(location.hash.split('?')[1] || '').get('q') || ''
  const input = h('input', { name: 'q', value: q, placeholder: 'Search by name or username', autofocus: true })
  const search = h('form', {
    class: 'card row',
    onsubmit: event => { event.preventDefault(); location.hash = `#/people?q=${encodeURIComponent(input.value)}` }
  }, h('div', { style: 'flex:1' }, input), h('button', { class: 'primary' }, 'Search'))

  let results
  if (q) {
    const found = await api('GET', `/users?q=${encodeURIComponent(q)}`)
    const others = found.data.filter(u => u.SystemUserId !== state.user.SystemUserId)
    results = h('div', { class: 'card' }, h('h2', {}, 'Results'),
      others.length ? others.map(u => personRow(u)) : h('p', { class: 'empty' }, 'No one matches that.'))
  } else {
    const [mine, incoming, everyone] = await Promise.all([
      api('GET', '/connections'),
      api('GET', '/connections?direction=incoming'),
      api('GET', '/users?$limit=50')
    ])
    const connected = new Set(mine.map(c => c.user.SystemUserId))
    const suggestions = everyone.data.filter(u => u.SystemUserId !== state.user.SystemUserId && !connected.has(u.SystemUserId))
    results = h('div', {},
      h('div', { class: 'card' }, h('h2', {}, 'Your connections'),
        mine.length ? mine.map(c => personRow(c.user, h('span', { class: 'badge' }, c.Nature))) : h('p', { class: 'empty' }, 'None yet.')),
      h('div', { class: 'card' }, h('h2', {}, 'Connected to you'),
        incoming.length ? incoming.map(c => personRow(c.user, h('span', { class: 'badge' }, c.Nature))) : h('p', { class: 'empty' }, 'No one yet.')),
      suggestions.length > 0 && h('div', { class: 'card' }, h('h2', {}, 'Others here'), suggestions.map(u => personRow(u))))
  }
  layout('people', search, results)
}

async function renderProfile (id) {
  const isMe = id === state.user.SystemUserId
  const user = await api('GET', `/users/${id}`)
  if (isMe) state.user = { ...state.user, ...user }

  const connect = attempt(async nature => {
    if (user.Connection && user.Connection.Nature === nature) {
      await api('DELETE', `/connections/${user.Connection.ConnectionId}`)
      toast('Connection removed.')
    } else {
      await api('POST', '/connections', { SystemUserId: id, Nature: nature })
      toast(nature === 'Block' ? 'Blocked.' : nature === 'Mute' ? 'Muted.' : `Added as ${nature.toLowerCase()}.`)
    }
    renderProfile(id)
  })

  const header = h('div', { class: 'card' },
    h('h1', {}, fullName(user), user.Status !== 'Active' && h('span', { class: 'badge warn' }, user.Status), user.IsAdmin && h('span', { class: 'badge' }, 'Admin')),
    h('div', { class: 'handle' }, `@${user.Username} · joined ${new Date(user.created_at).toLocaleDateString()}`),
    user.Bio && h('p', { class: 'body' }, user.Bio),
    !isMe && h('div', { class: 'row' },
      NATURES.map(n => h('button', { class: user.Connection && user.Connection.Nature === n ? 'on' : '', onclick: () => connect(n) }, n)),
      h('span', { class: 'hint' }, user.Connection ? 'Click the highlighted one again to remove it.' : 'Friends and acquaintances show up in your feed.')),
    isMe && editProfileForm(user))

  const posts = feedList({ scope: 'user', SystemUserId: id }, isMe ? "You haven't posted yet." : 'Nothing posted yet.')
  layout(isMe ? 'me' : 'people', header, posts.el)
}

function editProfileForm (user) {
  const form = h('form', {
    style: 'display:none;margin-top:12px',
    onsubmit: attempt(async event => {
      event.preventDefault()
      const data = formData(form)
      if (!data.Password) {
        delete data.Password
        delete data.CurrentPassword
      }
      data.Bio = data.Bio || null
      await api('PATCH', `/users/${user.SystemUserId}`, data)
      if (data.Password) {
        // Changing the password ends every session, this one included.
        await signIn(user.Email, data.Password)
        toast('Password changed. You were signed out everywhere else.')
      } else {
        toast('Profile saved.')
      }
      renderProfile(user.SystemUserId)
    })
  },
  h('div', { class: 'grid2' },
    field('First name', h('input', { name: 'FirstName', value: user.FirstName, required: true })),
    field('Last name', h('input', { name: 'LastName', value: user.LastName, required: true }))),
  field('Bio', h('textarea', { name: 'Bio', maxlength: 500 }, user.Bio || '')),
  h('div', { class: 'grid2' },
    field('New password', h('input', { name: 'Password', type: 'password', minlength: 8, autocomplete: 'new-password' }), 'Leave blank to keep your current password.'),
    field('Current password', h('input', { name: 'CurrentPassword', type: 'password', autocomplete: 'current-password' }), 'Needed only to change your password.')),
  h('button', { class: 'primary', style: 'margin-top:10px' }, 'Save'))
  return h('div', {},
    h('button', { onclick: () => { form.style.display = form.style.display === 'none' ? 'block' : 'none' } }, 'Edit profile'),
    form)
}

async function renderAdmin () {
  if (!state.user.IsAdmin) { location.hash = '#/'; return }
  const statusFilter = new URLSearchParams(location.hash.split('?')[1] || '').get('status') || ''

  const settingsForm = h('form', {
    class: 'card',
    onsubmit: attempt(async event => {
      event.preventDefault()
      state.settings = await api('PATCH', '/settings', readSettings(formData(settingsForm)))
      document.title = state.settings.SiteName
      toast('Settings saved.')
      renderAdmin()
    })
  },
  h('h2', {}, 'Site settings'),
  h('div', { class: 'grid2' },
    field('Name', h('input', { name: 'SiteName', value: state.settings.SiteName, required: true, maxlength: 80 })),
    field('Tagline', h('input', { name: 'SiteTagline', value: state.settings.SiteTagline || '', maxlength: 200 }))),
  settingsFieldset(state.settings),
  h('button', { class: 'primary' }, 'Save settings'))

  const query = new URLSearchParams({ $limit: 100 })
  if (statusFilter) query.set('UserStatusId', statusFilter)
  const users = await api('GET', `/users?${query}`)

  const act = attempt(async (user, Action, Days) => {
    if (Action === 'ban' && !confirm(`Ban @${user.Username}? They will be signed out and hidden everywhere.`)) return
    if (Action === 'reset-password' && !confirm(`Reset @${user.Username}'s password? They will be signed out everywhere and given a temporary password.`)) return
    const result = await api('POST', '/admin-actions', { SystemUserId: user.SystemUserId, Action, ...(Days ? { Days } : {}) })
    if (result.TemporaryPassword) {
      state.adminNotice = { user, password: result.TemporaryPassword }
    } else {
      toast(`Done: ${Action} @${user.Username}.`)
    }
    renderAdmin()
  })

  // Shown once, right after a reset; it is never retrievable again.
  const notice = state.adminNotice
  state.adminNotice = null
  const resetNotice = notice && h('div', { class: 'card focus' },
    h('h2', {}, `Temporary password for @${notice.user.Username}`),
    h('div', { class: 'row' },
      h('code', { class: 'temp-password' }, notice.password),
      navigator.clipboard && h('button', {
        onclick: attempt(async () => { await navigator.clipboard.writeText(notice.password); toast('Copied.') })
      }, 'Copy')),
    h('p', { class: 'hint' }, `Give this to ${fullName(notice.user)} privately. It won't be shown again. They will choose their own password when they sign in.`))

  const actionCell = user => {
    if (user.SystemUserId === state.user.SystemUserId) return h('span', { class: 'hint' }, 'you')
    const options = [
      user.Status === 'Unverified' && ['verify', 'Verify'],
      user.Status !== 'Active' && user.Status !== 'Unverified' && ['activate', 'Reinstate'],
      user.Status !== 'Limited' && ['limit', 'Limit to reading'],
      user.Status !== 'Suspended' && ['suspend', 'Suspend'],
      user.Status !== 'Banned' && ['ban', 'Ban'],
      user.IsAdmin ? ['demote', 'Remove admin'] : ['promote', 'Make admin'],
      ['reset-password', 'Reset password']
    ].filter(Boolean)
    const select = h('select', {}, options.map(([value, label]) => h('option', { value }, label)))
    const days = h('input', { type: 'number', min: 1, placeholder: 'days', style: 'width:70px', title: 'For limit or suspend: how many days. Blank means until reinstated.' })
    return h('div', { class: 'row' }, select, days,
      h('button', { onclick: () => act(user, select.value, days.value ? Number(days.value) : undefined) }, 'Apply'))
  }

  const filter = h('select', {
    onchange: event => { location.hash = `#/admin${event.target.value ? `?status=${event.target.value}` : ''}` }
  },
  [['', 'Everyone'], ['1', 'Unverified'], ['2', 'Active'], ['3', 'Limited'], ['4', 'Suspended'], ['5', 'Banned']]
    .map(([value, label]) => h('option', { value, selected: value === statusFilter }, label)))

  layout('admin',
    resetNotice,
    h('div', { class: 'card' },
      h('div', { class: 'spread' }, h('h2', {}, 'Members'), h('div', { style: 'width:160px' }, filter)),
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Member'), h('th', {}, 'Email'), h('th', {}, 'Status'), h('th', {}, 'Action'))),
        h('tbody', {}, users.data.map(u => h('tr', {},
          h('td', {}, userLink(u), h('div', { class: 'handle' }, `@${u.Username}`)),
          h('td', {}, u.Email),
          h('td', {}, u.Status, u.IsAdmin && h('span', { class: 'badge' }, 'Admin'),
            u.StatusGoodUntil && h('div', { class: 'hint' }, `until ${new Date(u.StatusGoodUntil).toLocaleDateString()}`)),
          h('td', {}, actionCell(u)))))),
      users.total > users.data.length && h('p', { class: 'hint' }, `Showing ${users.data.length} of ${users.total}.`)),
    settingsForm)
}

boot().catch(error => {
  mount(h('div', { class: 'narrow card' }, h('h2', {}, 'Something went wrong'), h('p', {}, error.message)))
})
