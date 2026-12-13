(function(JE) {
    'use strict';

    // The themes JE.themer only needs when a user runs one of them. enhanced/themer.js
    // asks for this group once it sees one of their marker variables (its
    // extraIdentifiers list), so every other page never downloads it. Keep that list
    // and the uniqueIdentifier of each theme below in step.
    JE.themer.registerThemes({
        // Catppuccin and Evergreen (everviolet) share one variable set
        catppuccin: {
            name: 'Catppuccin / Evergreen',
            uniqueIdentifier: '--main-background-transparent',
            variables: {
                panelBg: '--main-background-transparent',
                panelBgFallback: 'rgba(30, 30, 46, 0.8)',
                secondaryBg: '--second-background',
                secondaryBgFallback: 'rgba(24, 24, 37, 0.9)',
                primaryAccent: '--main-color',
                primaryAccentFallback: '#cba6f7',
                textColor: '--main-text',
                textColorFallback: '#cdd6f4',
                altAccent: '--hover-background-transparent',
                altAccentFallback: 'rgba(49, 50, 68, 0.7)',
                blur: null,
                blurFallback: '20px',
                logo: null,
                logoFallback: ''
            }
        },

        // Scyfin and Flow (same author family as Jellyfish, without its marker variable)
        scyfin: {
            name: 'Scyfin / Flow',
            uniqueIdentifier: '--primary-accent-color',
            variables: {
                panelBg: ['--tertiary-background-transparent', '--primary-background-color'],
                panelBgFallback: 'rgba(35, 35, 35, 0.85)',
                secondaryBg: ['--secondary-background-transparent', '--secondary-background-color'],
                secondaryBgFallback: 'rgba(0,0,0,0.6)',
                primaryAccent: '--primary-accent-color',
                primaryAccentFallback: '#00A4DC',
                textColor: null,
                textColorFallback: '#FFFFFF',
                altAccent: ['--alt-accent-color', '--secondary-accent-color'],
                altAccentFallback: 'rgba(255,255,255,0.1)',
                blur: '--blur',
                blurFallback: '10px',
                logo: null,
                logoFallback: ''
            }
        },

        // Finity
        finity: {
            name: 'Finity',
            uniqueIdentifier: '--theme-accent-color',
            variables: {
                panelBg: '--theme-background-color',
                panelBgFallback: 'rgba(24, 24, 24, 0.95)',
                secondaryBg: '--theme-black-alpha-med',
                secondaryBgFallback: 'rgba(0, 0, 0, 0.55)',
                primaryAccent: '--theme-accent-color',
                primaryAccentFallback: '#00a5dc',
                textColor: '--theme-text-color',
                textColorFallback: '#eee',
                altAccent: '--theme-white-alpha-med',
                altAccentFallback: 'rgba(255,255,255,0.1)',
                blur: null,
                blurFallback: '20px',
                logo: null,
                logoFallback: ''
            }
        },

        // Jamfin (British spelling in its variable names)
        jamfin: {
            name: 'Jamfin',
            uniqueIdentifier: '--theme-sidebar-background-colour',
            variables: {
                panelBg: '--theme-sidebar-background-colour',
                panelBgFallback: 'rgba(34, 34, 34, 0.95)',
                secondaryBg: '--theme-menu-background-colour',
                secondaryBgFallback: 'rgba(58, 58, 58, 0.5)',
                primaryAccent: '--theme-base-colour',
                primaryAccentFallback: '#696969',
                textColor: '--theme-text-colour',
                textColorFallback: '#dbdbdb',
                altAccent: '--theme-menu-shadow-colour',
                altAccentFallback: 'rgba(255,255,255,0.1)',
                blur: '--theme-blur',
                blurFallback: '16px',
                logo: null,
                logoFallback: ''
            }
        },

        // Abyss
        abyss: {
            name: 'Abyss',
            uniqueIdentifier: '--abyss-accent',
            variables: {
                panelBg: '--abyss-glass-tint',
                panelBgFallback: 'rgba(42, 42, 42, 0.9)',
                secondaryBg: null,
                secondaryBgFallback: 'rgba(0,0,0,0.3)',
                primaryAccent: '--abyss-accent',
                primaryAccentFallback: 'rgb(245, 245, 247)',
                textColor: null,
                textColorFallback: '#FFFFFF',
                altAccent: null,
                altAccentFallback: 'rgba(255,255,255,0.1)',
                blur: '--abyss-glass-blur',
                blurFallback: '15px',
                logo: null,
                logoFallback: ''
            }
        },

        // Finimalism (7 to 12)
        finimalism: {
            name: 'Finimalism',
            uniqueIdentifier: '--tint',
            variables: {
                panelBg: '--tint',
                panelBgFallback: 'rgba(3, 16, 41, 0.9)',
                secondaryBg: '--tint2',
                secondaryBgFallback: 'rgba(16, 60, 143, 0.5)',
                primaryAccent: '--accent',
                primaryAccentFallback: 'rgb(91, 194, 255)',
                textColor: null,
                textColorFallback: '#FFFFFF',
                altAccent: null,
                altAccentFallback: 'rgba(255,255,255,0.1)',
                blur: '--backdropBlur',
                blurFallback: '20px',
                logo: null,
                logoFallback: ''
            }
        },

        // infinitv
        infinitv: {
            name: 'infinitv',
            uniqueIdentifier: '--bgdarkness',
            variables: {
                panelBg: '--bgbar',
                panelBgFallback: 'rgba(31, 31, 31, 0.74)',
                secondaryBg: '--bgdark40',
                secondaryBgFallback: 'rgba(0, 0, 0, 0.4)',
                primaryAccent: '--accent100',
                primaryAccentFallback: '#00A4DC',
                textColor: null,
                textColorFallback: '#FFFFFF',
                altAccent: '--bgwhite10',
                altAccentFallback: 'rgba(255,255,255,0.1)',
                blur: '--blur',
                blurFallback: '5px',
                logo: null,
                logoFallback: ''
            }
        },

        // JellySkin
        jellyskin: {
            name: 'JellySkin',
            uniqueIdentifier: '--accent1-light',
            variables: {
                panelBg: null,
                panelBgFallback: 'rgba(0,0,0,0.9)',
                secondaryBg: '--accent1-dark',
                secondaryBgFallback: 'rgba(0,0,0,0.3)',
                primaryAccent: '--accent1-light',
                primaryAccentFallback: '#a95bc2',
                textColor: null,
                textColorFallback: '#FFFFFF',
                altAccent: '--accent1-light-opacity1',
                altAccentFallback: 'rgba(255,255,255,0.1)',
                blur: null,
                blurFallback: '20px',
                logo: null,
                logoFallback: ''
            }
        },

        // Ultrachromic, Monochromic and the other CTalvio presets
        ultrachromic: {
            name: 'Ultrachromic',
            uniqueIdentifier: '--indicator',
            variables: {
                panelBg: null,
                panelBgFallback: 'rgba(0,0,0,0.9)',
                secondaryBg: null,
                secondaryBgFallback: 'rgba(0,0,0,0.3)',
                primaryAccent: ['--selection', '--indicator'],
                primaryAccentFallback: 'rgb(0, 164, 220)',
                textColor: null,
                textColorFallback: '#FFFFFF',
                altAccent: null,
                altAccentFallback: 'rgba(255,255,255,0.1)',
                blur: null,
                blurFallback: '20px',
                logo: null,
                logoFallback: ''
            }
        },

        // Glassmorphism (alexyle). Better Jellyfin UI sets the same palette variables.
        glassmorphism: {
            name: 'Glassmorphism',
            uniqueIdentifier: '--jf-prim-primary-main',
            variables: {
                panelBg: '--jf-palette-background-transparent',
                panelBgFallback: 'rgba(35, 35, 40, 0.8)',
                secondaryBg: '--jf-palette-secondary-main-transparent',
                secondaryBgFallback: 'rgba(0, 164, 220, 0.2)',
                primaryAccent: '--jf-palette-primary-main',
                primaryAccentFallback: 'rgb(0, 164, 220)',
                textColor: '--jf-palette-text-primary',
                textColorFallback: '#FFFFFF',
                altAccent: '--jf-palette-primary-main-transparent',
                altAccentFallback: 'rgba(255,255,255,0.1)',
                blur: null,
                blurFallback: '16px',
                logo: null,
                logoFallback: ''
            }
        }
    });
})(window.JellyfinEnhanced);
