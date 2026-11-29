(() => {
    const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9\s])\S{8,64}$/;
    const RULES = [
        { key: 'length', test: (v) => v.length >= 8 && v.length <= 64 },
        { key: 'lower', test: (v) => /[a-z]/.test(v) },
        { key: 'upper', test: (v) => /[A-Z]/.test(v) },
        { key: 'number', test: (v) => /[0-9]/.test(v) },
        { key: 'special', test: (v) => /[^A-Za-z0-9\s]/.test(v) },
        { key: 'space', test: (v) => v.length > 0 && !/\s/.test(v) }
    ];

    const requestForm = document.getElementById('requestResetForm');
    const confirmForm = document.getElementById('confirmResetForm');
    const emailInput = document.getElementById('fpEmail');
    const rollNoInput = document.getElementById('fpRollNo');
    const codeInput = document.getElementById('fpCode');
    const newPassInput = document.getElementById('fpNewPassword');
    const confirmPassInput = document.getElementById('fpConfirmPassword');

    const subtitleEl = document.getElementById('fpSubtitle');
    const stepPill1 = document.getElementById('stepPill1');
    const stepPill2 = document.getElementById('stepPill2');
    const resetCodeBanner = document.getElementById('resetCodeBanner');
    const resetCodeDisplay = document.getElementById('resetCodeDisplay');
    const copyCodeBtn = document.getElementById('copyCodeBtn');
    const backToStep1Btn = document.getElementById('backToStep1Btn');

    const strengthFill = document.getElementById('fpStrengthFill');
    const strengthLabel = document.getElementById('fpStrengthLabel');
    const rulesList = document.getElementById('fpRules');

    let verifiedEmail = '';
    let currentGeneratedCode = '';

    function notify(msg, type) {
        if (typeof window.showToast === 'function') {
            window.showToast(msg, type);
        }
    }

    // Eye toggles for password fields
    document.querySelectorAll('.fp-eye-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            const target = document.getElementById(btn.dataset.target);
            if (!target) return;
            const reveal = target.type === 'password';
            target.type = reveal ? 'text' : 'password';
            btn.innerHTML = reveal
                ? '<i class="fa-solid fa-eye"></i>'
                : '<i class="fa-solid fa-eye-slash"></i>';
            btn.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
        });
    });

    // Live password strength + rule checklist
    function updateStrengthUI() {
        const value = newPassInput.value;
        let passed = 0;

        RULES.forEach((rule) => {
            const ok = rule.test(value);
            if (ok) passed++;
            const li = rulesList.querySelector(`li[data-rule="${rule.key}"]`);
            if (!li) return;
            const icon = li.querySelector('i');
            li.classList.toggle('valid', ok);
            li.classList.toggle('invalid', value.length > 0 && !ok);
            icon.className = ok
                ? 'fa-solid fa-circle-check'
                : (value.length > 0 ? 'fa-solid fa-circle-xmark' : 'fa-regular fa-circle');
        });

        const percent = value ? (passed / RULES.length) * 100 : 0;
        let label = '\u2014';
        let color = '#94a3b8';

        if (value) {
            if (passed <= 2) { label = 'Weak'; color = '#dc3545'; }
            else if (passed <= 4) { label = 'Medium'; color = '#f59e0b'; }
            else if (passed === 5) { label = 'Good'; color = '#eab308'; }
            else { label = 'Strong'; color = '#16a34a'; }
        }

        strengthFill.style.width = `${percent}%`;
        strengthFill.style.backgroundColor = color;
        strengthLabel.textContent = label;
        strengthLabel.style.color = color;
    }

    newPassInput.addEventListener('input', updateStrengthUI);
    updateStrengthUI();

    function showStep(stepNumber) {
        if (stepNumber === 1) {
            requestForm.classList.remove('fp-hidden');
            confirmForm.classList.add('fp-hidden');
            stepPill1.classList.add('active');
            stepPill1.classList.remove('done');
            stepPill2.classList.remove('active');
            subtitleEl.textContent =
                'Verify your registered email and college roll number to get a 6-digit reset code.';
        } else {
            requestForm.classList.add('fp-hidden');
            confirmForm.classList.remove('fp-hidden');
            stepPill1.classList.remove('active');
            stepPill1.classList.add('done');
            stepPill2.classList.add('active');
            subtitleEl.textContent =
                'Enter your 6-digit reset code and choose a strong new password.';
        }
    }

    // Copy code button
    if (copyCodeBtn) {
        copyCodeBtn.addEventListener('click', async () => {
            if (!currentGeneratedCode) return;
            try {
                await navigator.clipboard.writeText(currentGeneratedCode);
                copyCodeBtn.innerHTML = '<i class="fa-solid fa-check"></i> Copied';
                codeInput.value = currentGeneratedCode;
                setTimeout(() => {
                    copyCodeBtn.innerHTML = '<i class="fa-regular fa-copy"></i> Copy';
                }, 1800);
            } catch (e) {
                codeInput.value = currentGeneratedCode;
                notify('Code filled into the verification box.', 'info');
            }
        });
    }

    if (backToStep1Btn) {
        backToStep1Btn.addEventListener('click', () => {
            resetCodeBanner.classList.add('fp-hidden');
            currentGeneratedCode = '';
            codeInput.value = '';
            newPassInput.value = '';
            confirmPassInput.value = '';
            updateStrengthUI();
            showStep(1);
        });
    }

    // Step 1: Request reset code
    requestForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const email = emailInput.value.trim();
        const rollNo = rollNoInput.value.trim();
        const btn = document.getElementById('requestResetBtn');

        if (!email || !rollNo) {
            notify('Please enter both your registered email and roll number.', 'error');
            return;
        }

        const originalText = btn.textContent;
        btn.textContent = 'Verifying...';
        btn.disabled = true;

        try {
            const net = window.LostKartNet;
            const fetcher = net
                ? net.resilientFetch(
                      '/api/auth/forgot-password',
                      {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ email, rollNo })
                      },
                      {
                          retries: 2,
                          timeoutMs: 10000,
                          onRetry: (attempt, total) => {
                              btn.textContent = `Retrying (${attempt + 1}/${total})...`;
                          }
                      }
                  )
                : fetch('/api/auth/forgot-password', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ email, rollNo })
                  });
            const response = await fetcher;
            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                notify(data.message || 'Could not verify your account.', 'error');
                return;
            }

            verifiedEmail = email;
            if (data.deliveryMode === 'in-app' && data.resetCode) {
                currentGeneratedCode = String(data.resetCode);
                resetCodeDisplay.textContent = currentGeneratedCode;
                resetCodeBanner.classList.remove('fp-hidden');
                codeInput.value = currentGeneratedCode;
            } else {
                currentGeneratedCode = '';
                resetCodeBanner.classList.add('fp-hidden');
                codeInput.value = '';
            }

            notify(data.message || 'Verification code generated.', 'success');
            showStep(2);
            (currentGeneratedCode ? newPassInput : codeInput).focus();
        } catch (err) {
            console.error('Forgot password error:', err);
            notify('Server error. Please try again in a moment.', 'error');
        } finally {
            btn.textContent = originalText;
            btn.disabled = false;
        }
    });

    // Step 2: Confirm code & update password
    confirmForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const code = codeInput.value.trim();
        const newPassword = newPassInput.value;
        const confirmPassword = confirmPassInput.value;
        const btn = document.getElementById('confirmResetBtn');

        if (!/^\d{6}$/.test(code)) {
            notify('Please enter the valid 6-digit verification code.', 'error');
            codeInput.focus();
            return;
        }

        if (!PASSWORD_REGEX.test(newPassword)) {
            notify(
                'Password must be 8–64 chars with uppercase, lowercase, a number, and a special character (no spaces).',
                'error'
            );
            newPassInput.focus();
            return;
        }

        if (newPassword !== confirmPassword) {
            notify('Passwords do not match.', 'error');
            confirmPassInput.focus();
            return;
        }

        const originalText = btn.textContent;
        btn.textContent = 'Updating...';
        btn.disabled = true;

        try {
            const net = window.LostKartNet;
            const fetcher = net
                ? net.resilientFetch(
                      '/api/auth/reset-password',
                      {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                              email: verifiedEmail || emailInput.value.trim(),
                              resetCode: code,
                              newPassword
                          })
                      },
                      {
                          retries: 2,
                          timeoutMs: 10000,
                          onRetry: (attempt, total) => {
                              btn.textContent = `Retrying (${attempt + 1}/${total})...`;
                          }
                      }
                  )
                : fetch('/api/auth/reset-password', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                          email: verifiedEmail || emailInput.value.trim(),
                          resetCode: code,
                          newPassword
                      })
                  });
            const response = await fetcher;
            const data = await response.json().catch(() => ({}));

            if (!response.ok) {
                notify(data.message || 'Could not reset password.', 'error');
                return;
            }

            notify(data.message || 'Password updated! Redirecting to login...', 'success');
            if (window.LostKartLoader && typeof window.LostKartLoader.show === 'function') {
                window.LostKartLoader.show();
            }
            setTimeout(() => {
                window.location.href = 'login.html';
            }, 1100);
        } catch (err) {
            console.error('Reset password error:', err);
            notify('Server error while resetting password.', 'error');
        } finally {
            btn.textContent = originalText;
            btn.disabled = false;
        }
    });
})();
