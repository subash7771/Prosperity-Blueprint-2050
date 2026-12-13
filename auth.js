const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const loginTab = document.getElementById('login-tab');
const registerTab = document.getElementById('register-tab');
const authTabs = document.getElementById('auth-tabs');
const authMessage = document.getElementById('auth-message');
const authAccount = document.getElementById('auth-account');
const oauthOptions = document.getElementById('oauth-options');
const verificationPanel = document.getElementById('verification-panel');
const verificationEmail = document.getElementById('verification-email');
const verificationStatus = document.getElementById('verification-status');
const profileForm = document.getElementById('profile-form');
const registerPassword = document.getElementById('register-password');
const passwordMeter = document.querySelector('.password-strength');
const passwordHint = document.getElementById('password-hint');
const profilePhoto = document.getElementById('profile-photo');
const removePhotoButton = document.getElementById('remove-photo');
let removePhoto = false;
let photoPreviewUrl = null;
let savedPhoto = false;
let currentInitials = '';
let currentAccountUser = null;
let verificationToken = '';
let verificationMode = 'pending';
let googleSignInEnabled = false;

function authText(ne, en) {
  return document.documentElement.lang === 'en' ? en : ne;
}

function setAuthMessage(ne, en, isError = false) {
  authMessage.textContent = authText(ne, en);
  authMessage.style.color = isError ? 'var(--crimson)' : 'var(--green)';
}

function setAuthMode(mode) {
  const isLogin = mode === 'login';
  loginTab.setAttribute('aria-selected', String(isLogin));
  registerTab.setAttribute('aria-selected', String(!isLogin));
  loginForm.hidden = !isLogin;
  registerForm.hidden = isLogin;
  authAccount.hidden = true;
  verificationPanel.hidden = true;
  oauthOptions.hidden = !googleSignInEnabled;
  authMessage.textContent = '';
}

function showVerificationPanel(email, mode = 'pending') {
  verificationMode = mode;
  verificationEmail.value = email || '';
  verificationPanel.hidden = false;
  oauthOptions.hidden = true;
  authTabs.hidden = true;
  authAccount.hidden = true;
  loginForm.hidden = true;
  registerForm.hidden = true;
  authMessage.textContent = '';
  verificationStatus.textContent = '';
  renderVerificationPanel();
}

function renderVerificationPanel() {
  const confirming = verificationMode === 'confirm';
  document.getElementById('verification-title').textContent = confirming
    ? authText('इमेल ठेगाना प्रमाणित गर्नुहोस्', 'Verify your email address')
    : authText('तपाईंको इमेल जाँच गर्नुहोस्', 'Check your email');
  document.getElementById('verification-description').textContent = confirming
    ? authText('खाता सक्रिय गर्न तलको बटन थिचेर इमेल प्रमाणित गर्नुहोस्।', 'Confirm your email with the button below to activate your account.')
    : authText('हामीले खाता सक्रिय गर्ने लिंक पठाएका छौँ। नआएमा केही बेरपछि फेरि पठाउन सक्नुहुन्छ।', 'We sent an account activation link. If it does not arrive, you can request another shortly.');
  const confirmButton = document.getElementById('confirm-email-button');
  confirmButton.textContent = authText('इमेल प्रमाणित गर्नुहोस्', 'Verify email');
  confirmButton.hidden = !confirming;
  const resendButton = document.getElementById('resend-verification-button');
  resendButton.textContent = authText('पुष्टिकरण लिंक फेरि पठाउनुहोस्', 'Resend verification link');
  resendButton.hidden = confirming;
}

function showAccount(user) {
  currentAccountUser = user;
  document.getElementById('account-name').textContent = user.name;
  document.getElementById('account-email').textContent = user.email;
  document.getElementById('account-id').textContent = `#${user.id}`;
  document.getElementById('profile-name').value = user.name;
  document.getElementById('profile-location').value = user.location || '';
  document.getElementById('profile-phone').value = user.phone || '';
  document.getElementById('profile-bio').value = user.bio || '';
  updateProfileSummary(user);
  const avatar = document.getElementById('profile-avatar');
  const initials = user.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => Array.from(part)[0] || '')
    .join('')
    .toLocaleUpperCase();
  currentInitials = initials;
  savedPhoto = Boolean(user.hasPhoto);
  avatar.textContent = initials;
  avatar.querySelector('img')?.remove();
  if (savedPhoto) showAvatarImage(`/api/auth/photo?v=${Date.now()}`);
  profilePhoto.value = '';
  removePhoto = false;
  if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  photoPreviewUrl = null;
  updateJoinedDate(user.createdAt);
  authAccount.hidden = false;
  oauthOptions.hidden = true;
  loginForm.hidden = true;
  registerForm.hidden = true;
  authTabs.hidden = true;
  authMessage.textContent = '';
}

async function sendAuthRequest(endpoint, payload, method = 'POST') {
  const response = await fetch(endpoint, {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'Request failed.');
    error.verificationRequired = Boolean(result.verificationRequired);
    error.email = result.email || '';
    throw error;
  }
  return result;
}

function bindForm(form, endpoint) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submitButton = form.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    authMessage.textContent = '';
    try {
      const payload = Object.fromEntries(new FormData(form));
      if (form === registerForm && payload.password !== payload.confirmPassword) {
        setAuthMessage('पासवर्डहरू मेल खाएनन्।', 'Passwords do not match.', true);
        return;
      }
      delete payload.confirmPassword;
      const result = await sendAuthRequest(endpoint, payload);
      form.reset();
      updatePasswordStrength('');
      if (result.verificationRequired) {
        showVerificationPanel(result.email);
        return;
      }
      showAccount(result.user);
      setAuthMessage('लग इन सफल भयो।', 'You are logged in.');
    } catch (error) {
      if (error.verificationRequired) {
        showVerificationPanel(error.email);
        return;
      }
      authMessage.textContent = error.message || authText('जडान हुन सकेन। फेरि प्रयास गर्नुहोस्।', 'Unable to connect. Please try again.');
      authMessage.style.color = 'var(--crimson)';
    } finally {
      submitButton.disabled = false;
    }
  });
}

loginTab.addEventListener('click', () => setAuthMode('login'));
registerTab.addEventListener('click', () => setAuthMode('register'));
bindForm(loginForm, '/api/auth/login');
bindForm(registerForm, '/api/auth/register');

document.getElementById('resend-verification-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  verificationStatus.textContent = '';
  try {
    await sendAuthRequest('/api/auth/verification/resend', { email: verificationEmail.value });
    verificationStatus.textContent = authText(
      'प्रमाणित गर्नुपर्ने खाता भए लिंक पठाइनेछ। भर्खरै माग्नुभएको भए एक मिनेटपछि फेरि प्रयास गर्नुहोस्।',
      'If an account needs verification, a link will be sent. If you just requested one, try again in a minute.'
    );
    verificationStatus.style.color = 'var(--green)';
  } catch (error) {
    verificationStatus.textContent = error.message || authText('लिंक पठाउन सकिएन। फेरि प्रयास गर्नुहोस्।', 'Unable to send the link. Please try again.');
    verificationStatus.style.color = 'var(--crimson)';
  } finally {
    button.disabled = false;
  }
});

document.getElementById('confirm-email-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  if (!verificationToken) {
    verificationStatus.textContent = authText('लिंक अमान्य वा म्याद सकिएको छ। नयाँ लिंक पठाउनुहोस्।', 'This link is invalid or expired. Request a new one.');
    verificationStatus.style.color = 'var(--crimson)';
    verificationMode = 'pending';
    renderVerificationPanel();
    return;
  }
  button.disabled = true;
  verificationStatus.textContent = '';
  try {
    await sendAuthRequest('/api/auth/verify-email', { token: verificationToken });
    verificationToken = '';
    history.replaceState(null, '', '/#account');
    const email = verificationEmail.value;
    authTabs.hidden = false;
    setAuthMode('login');
    document.getElementById('login-form').elements.email.value = email;
    setAuthMessage('इमेल प्रमाणित भयो। अब लग इन गर्नुहोस्।', 'Email verified. You can now log in.');
  } catch (error) {
    verificationToken = '';
    verificationMode = 'pending';
    renderVerificationPanel();
    verificationStatus.textContent = error.message || authText('यो प्रमाणिकरण लिंक प्रयोग गर्न सकिएन।', 'This verification link could not be used.');
    verificationStatus.style.color = 'var(--crimson)';
  } finally {
    button.disabled = false;
  }
});

document.getElementById('back-to-login-button').addEventListener('click', () => {
  const email = verificationEmail.value;
  authTabs.hidden = false;
  setAuthMode('login');
  document.getElementById('login-form').elements.email.value = email;
});

document.querySelectorAll('.password-toggle').forEach(button => {
  button.addEventListener('click', () => {
    const input = button.closest('.password-input').querySelector('input');
    const showing = input.type === 'password';
    input.type = showing ? 'text' : 'password';
    button.textContent = showing
      ? authText(button.dataset.hideNe, button.dataset.hideEn)
      : authText(button.dataset.showNe, button.dataset.showEn);
    button.setAttribute('aria-pressed', String(showing));
  });
  button.dataset.showNe = button.dataset.ne;
  button.dataset.showEn = button.dataset.en;
  button.dataset.hideNe = 'लुकाउनुहोस्';
  button.dataset.hideEn = 'Hide';
});

function updatePasswordStrength(password) {
  const checks = [
    password.length >= 10,
    /[a-z]/.test(password) && /[A-Z]/.test(password),
    /\d/.test(password),
    /[^A-Za-z0-9]/.test(password)
  ];
  const score = password ? checks.filter(Boolean).length : 0;
  const meterFill = passwordMeter.querySelector('span');
  const colors = ['var(--crimson)', '#d98b22', '#b6a321', 'var(--green)'];
  const neLabels = ['पासवर्ड बल: लेख्न सुरु गर्नुहोस्', 'कमजोर', 'ठीकै', 'राम्रो', 'बलियो'];
  const enLabels = ['Password strength: start typing', 'Weak', 'Fair', 'Good', 'Strong'];
  meterFill.style.width = `${score * 25}%`;
  meterFill.style.background = score ? colors[score - 1] : 'transparent';
  passwordMeter.setAttribute('aria-valuenow', String(score));
  passwordHint.textContent = authText(neLabels[score], enLabels[score]);
}

registerPassword.addEventListener('input', () => updatePasswordStrength(registerPassword.value));

profileForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = profileForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const payload = new FormData(profileForm);
    payload.set('removePhoto', String(removePhoto));
    const response = await fetch('/api/auth/profile', {
      method: 'PATCH',
      credentials: 'same-origin',
      body: payload
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Request failed.');
    showAccount(result.user);
    setAuthMessage('प्रोफाइल सुरक्षित भयो।', 'Profile updated.');
  } catch (error) {
    authMessage.textContent = error.message || authText('प्रोफाइल सुरक्षित भएन।', 'Unable to update profile.');
    authMessage.style.color = 'var(--crimson)';
  } finally {
    button.disabled = false;
  }
});

profilePhoto.addEventListener('change', () => {
  const file = profilePhoto.files[0];
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
    profilePhoto.value = '';
    if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
    photoPreviewUrl = null;
    removePhoto = false;
    document.getElementById('profile-avatar').textContent = currentInitials;
    if (savedPhoto) showAvatarImage(`/api/auth/photo?v=${Date.now()}`);
    setAuthMessage('JPEG, PNG वा WebP फोटो २ MB भित्र छान्नुहोस्।', 'Choose a JPEG, PNG or WebP photo under 2 MB.', true);
    return;
  }
  if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  photoPreviewUrl = URL.createObjectURL(file);
  removePhoto = false;
  showAvatarImage(photoPreviewUrl);
  authMessage.textContent = '';
});

removePhotoButton.addEventListener('click', () => {
  profilePhoto.value = '';
  removePhoto = true;
  if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  photoPreviewUrl = null;
  const avatar = document.getElementById('profile-avatar');
  avatar.querySelector('img')?.remove();
  avatar.textContent = currentInitials;
  authMessage.textContent = '';
});

function showAvatarImage(source) {
  const avatar = document.getElementById('profile-avatar');
  avatar.querySelector('img')?.remove();
  const image = document.createElement('img');
  image.src = source;
  image.alt = '';
  image.addEventListener('error', () => image.remove(), { once: true });
  avatar.append(image);
}

document.getElementById('logout-button').addEventListener('click', async () => {
  const button = document.getElementById('logout-button');
  button.disabled = true;
  try {
    await sendAuthRequest('/api/auth/logout', {});
    authTabs.hidden = false;
    setAuthMode('login');
    setAuthMessage('तपाईं लग आउट हुनुभयो।', 'You have been logged out.');
  } catch (error) {
    authMessage.textContent = error.message || authText('लग आउट हुन सकेन।', 'Unable to log out.');
    authMessage.style.color = 'var(--crimson)';
  } finally {
    button.disabled = false;
  }
});

window.addEventListener('site-language-change', () => {
  const joinedDate = document.getElementById('account-joined');
  if (!authAccount.hidden) updateJoinedDate(joinedDate.dataset.isoDate);
  if (!authAccount.hidden && currentAccountUser) updateProfileSummary(currentAccountUser);
  if (!verificationPanel.hidden) renderVerificationPanel();
  if (registerPassword.value) updatePasswordStrength(registerPassword.value);
  document.querySelectorAll('.password-toggle').forEach(button => {
    const input = button.closest('.password-input').querySelector('input');
    button.textContent = input.type === 'password'
      ? authText(button.dataset.showNe, button.dataset.showEn)
      : authText(button.dataset.hideNe, button.dataset.hideEn);
  });
});

function updateProfileSummary(user) {
  document.getElementById('account-location').textContent = user.location || authText('उल्लेख गरिएको छैन', 'Not provided');
  document.getElementById('account-phone').textContent = user.phone || authText('उल्लेख गरिएको छैन', 'Not provided');
  document.getElementById('account-bio').textContent = user.bio || authText('उल्लेख गरिएको छैन', 'Not provided');
}

function updateJoinedDate(createdAt) {
  const joined = document.getElementById('account-joined');
  joined.dataset.isoDate = createdAt || '';
  if (!createdAt) {
    joined.textContent = authText('मिति उपलब्ध छैन', 'Date unavailable');
    return;
  }
  const date = new Date(createdAt);
  joined.textContent = Number.isNaN(date.getTime())
    ? authText('मिति उपलब्ध छैन', 'Date unavailable')
    : new Intl.DateTimeFormat(document.documentElement.lang === 'en' ? 'en-US' : 'ne-NP', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }).format(date);
}

const verificationFromLink = new URLSearchParams(window.location.search).get('verify');
if (verificationFromLink) {
  verificationToken = verificationFromLink;
  showVerificationPanel('', 'confirm');
} else {
  const oauthError = new URLSearchParams(window.location.search).get('oauth_error');
  if (oauthError) {
    const messages = {
      not_configured: ['Google login is not configured yet.', 'Google sign-in is not configured yet.'],
      cancelled: ['Google login रद्द गरियो।', 'Google sign-in was cancelled.'],
      invalid_state: ['सुरक्षा जाँच पूरा भएन। फेरि प्रयास गर्नुहोस्।', 'The security check failed. Please try again.'],
      invalid_response: ['Google बाट मान्य प्रतिक्रिया आएन। फेरि प्रयास गर्नुहोस्।', 'Google returned an invalid response. Please try again.'],
      failed: ['Google बाट लग इन गर्न सकिएन। फेरि प्रयास गर्नुहोस्।', 'Google sign-in failed. Please try again.']
    };
    const message = messages[oauthError] || messages.failed;
    setAuthMessage(...message, true);
    history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  }
  const oauthSuccess = new URLSearchParams(window.location.search).get('oauth_success') === 'google';
  if (oauthSuccess) history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`);
  fetch('/api/auth/providers', { credentials: 'same-origin' })
    .then(response => {
      if (!response.ok) throw new Error('Unable to check sign-in providers.');
      return response.json();
    })
    .then(providers => {
      googleSignInEnabled = providers.google === true;
      oauthOptions.hidden = !googleSignInEnabled || !authAccount.hidden || !verificationPanel.hidden;
    })
    .catch(() => {
      googleSignInEnabled = false;
      oauthOptions.hidden = true;
    });
  fetch('/api/auth/me', { credentials: 'same-origin' })
    .then(response => {
      if (!response.ok) throw new Error('Unable to check account status.');
      return response.json();
    })
    .then(result => {
      if (result.user) {
        showAccount(result.user);
        if (oauthSuccess) setAuthMessage('Google बाट लग इन सफल भयो।', 'You are signed in with Google.');
      }
    })
    .catch(() => setAuthMessage('खाता सेवा हाल उपलब्ध छैन।', 'The account service is currently unavailable.', true));
}
