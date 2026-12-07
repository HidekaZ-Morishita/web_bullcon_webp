function initFooter() {
    const fetchOptions = {
        cache: 'no-store',
        headers: {
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Pragma': 'no-cache'
        }
    };
    fetch('/html/_footer.html?v=' + Date.now(), fetchOptions)
        .then(response => { if (!response.ok) { throw new Error('Failed to load footer: ' + response.statusText); } return response.text(); })
        .then(data => {
            const footerPlaceholder = document.getElementById('footer-placeholder');
            if (footerPlaceholder) {
                footerPlaceholder.innerHTML = data;
                const copyrightYearEl = footerPlaceholder.querySelector('#footer-copyright-year');
                if (copyrightYearEl) {
                    copyrightYearEl.textContent = String(new Date().getFullYear());
                }
                const backToTopBtn = document.createElement('button');
                backToTopBtn.id = 'to-top-button';
                backToTopBtn.className = 'back-to-top';
                backToTopBtn.textContent = '↑';
                footerPlaceholder.parentNode.appendChild(backToTopBtn);
                const footer = document.querySelector('.footer');
                if (backToTopBtn && footer) {
                    const checkPosition = () => {
                        if (window.scrollY > 200) {
                            backToTopBtn.style.opacity = '1';
                            backToTopBtn.style.visibility = 'visible';
                        } else {
                            backToTopBtn.style.opacity = '0';
                            backToTopBtn.style.visibility = 'hidden';
                        }
                        const windowBottom = window.scrollY + window.innerHeight;
                        const footerTop = footer.offsetTop;
                        if (windowBottom > footerTop) {
                            const buttonBottom = windowBottom - footerTop + 20;
                            document.documentElement.style.setProperty('--back-to-top-bottom', `${buttonBottom}px`);
                        } else {
                            document.documentElement.style.setProperty('--back-to-top-bottom', '20px');
                        }
                    };
                    window.addEventListener('scroll', checkPosition);
                    window.addEventListener('resize', checkPosition);
                    checkPosition();
                    backToTopBtn.addEventListener('click', (e) => {
                        e.preventDefault();
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                    });
                }
            }
        })
        .catch(error => {
            console.error('Error fetching footer:', error);
            const footerPlaceholder = document.getElementById('footer-placeholder');
            if (footerPlaceholder) {
                footerPlaceholder.innerHTML = '<p>フッターの読み込みに失敗しました。</p>';
            }
        });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initFooter);
} else {
    initFooter();
}
