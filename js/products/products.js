document.addEventListener('DOMContentLoaded', () => {
    const productGrid = document.querySelector('.product-grid');
    const categoryListPC = document.getElementById('category-list');
    const categoryListMobile = document.getElementById('mobile-category-list');
    const mobileFilter = document.getElementById('mobile-category-filter');
    const mobileTrigger = document.getElementById('mobile-category-trigger');
    const mobileCurrentLabel = document.getElementById('mobile-category-current');
    const mobileActionText = mobileTrigger ? mobileTrigger.querySelector('.mobile-category-action-text') : null;

    const urlParams = new URLSearchParams(window.location.search);
    let initialCategory = urlParams.get('category');
    const categoryNameMap = new Map([['all', 'すべて']]);

    function setMobilePanelOpen(isOpen) {
        if (!mobileFilter || !mobileTrigger) return;
        mobileFilter.classList.toggle('is-open', isOpen);
        mobileTrigger.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        if (mobileActionText) {
            mobileActionText.textContent = isOpen ? '閉じる' : '絞り込む';
        }
    }

    if (mobileTrigger) {
        mobileTrigger.addEventListener('click', () => {
            const isOpen = mobileFilter.classList.contains('is-open');
            setMobilePanelOpen(!isOpen);
        });
    }

    fetch('../../html/products/products_data.json')
        .then(response => {
            if (!response.ok) {
                throw new Error('Network response was not ok');
            }
            return response.json();
        })
        .then(data => {
            const categories = data.products_data.categories;
            const allCategory = { id: 'all', name: 'すべて', url: '/html/products/products.html?category=all' };

            categoryListPC.appendChild(createCategoryButton(allCategory, false));
            if (categoryListMobile) {
                categoryListMobile.appendChild(createCategoryButton(allCategory, true));
            }

            categories.forEach(category => {
                categoryNameMap.set(category.id, category.name);
                categoryListPC.appendChild(createCategoryButton(category, false));
                if (categoryListMobile) {
                    categoryListMobile.appendChild(createCategoryButton(category, true));
                }
            });

            renderProducts(categories);

            if (!initialCategory || !categories.find(cat => cat.id === initialCategory)) {
                initialCategory = 'all';
            }
            filterProducts(initialCategory);

            document.querySelectorAll('.category-button').forEach(button => {
                button.addEventListener('click', (event) => {
                    const selectedCategory = event.currentTarget.getAttribute('data-category-id');
                    filterProducts(selectedCategory);
                    window.history.pushState({ path: `?category=${selectedCategory}` }, '', `?category=${selectedCategory}`);
                    setMobilePanelOpen(false);
                });
            });
        })
        .catch(error => console.error('Error fetching product data:', error));

    function createCategoryButton(category, isMobile) {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = category.name;
        button.classList.add('category-button');
        if (isMobile) {
            button.classList.add('category-tab-mobile');
        } else {
            button.classList.add('category-tab');
        }
        button.setAttribute('data-category', category.id);
        button.setAttribute('data-category-id', category.id);
        li.appendChild(button);
        return li;
    }

    function renderProducts(categories) {
        productGrid.innerHTML = '';
        categories.forEach(category => {
            category.products.forEach(product => {
                const productItem = document.createElement('div');
                productItem.classList.add('product-item', category.id);

                const productLink = document.createElement('a');
                productLink.href = product.main_page.url;

                const productImageContainer = document.createElement('div');
                productImageContainer.classList.add('product-image-container');

                const productImage = document.createElement('img');
                productImage.src = `${product.image_path}`;
                productImage.alt = product.name;
                productImageContainer.appendChild(productImage);

                const productDetails = document.createElement('div');
                productDetails.classList.add('product-details');

                const productTitle = document.createElement('h3');
                productTitle.classList.add('product-title');
                productTitle.textContent = product.name;

                const productDescription = document.createElement('p');
                productDescription.classList.add('product-description');
                productDescription.textContent = product.short_description;

                productDetails.appendChild(productTitle);
                productDetails.appendChild(productDescription);

                productLink.appendChild(productImageContainer);
                productLink.appendChild(productDetails);
                productItem.appendChild(productLink);
                productGrid.appendChild(productItem);
            });
        });
    }

    function filterProducts(category) {
        const allButtons = document.querySelectorAll('.category-button');
        allButtons.forEach(btn => btn.classList.remove('active'));
        document.querySelectorAll(`[data-category="${category}"]`).forEach(btn => btn.classList.add('active'));

        if (mobileCurrentLabel) {
            mobileCurrentLabel.textContent = categoryNameMap.get(category) || 'すべて';
        }

        const productItems = document.querySelectorAll('.product-item');
        productItems.forEach(item => {
            if (category === 'all' || item.classList.contains(category)) {
                item.style.display = 'block';
            } else {
                item.style.display = 'none';
            }
        });
    }

    window.addEventListener('popstate', function () {
        const params = new URLSearchParams(window.location.search);
        const category = params.get('category') || 'all';
        filterProducts(category);
    });
});
