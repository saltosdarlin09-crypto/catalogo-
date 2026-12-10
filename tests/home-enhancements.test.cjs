const { readStorefrontSource, readAdminSource } = require('./_helpers/page-source.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const home=require('../public/home-enhancements.js');
const index=readStorefrontSource();
const admin=readAdminSource();
const css=fs.readFileSync('public/home-enhancements.css','utf8');
test('normaliza categorías conservando tildes y evita diferencias de mayúsculas',()=>{
 assert.deepEqual(home.uniqueCategories(['LABIALES','labiales',' Labiales ','CEJAS',' CUIDADO   FACIAL','PESTAÑAS']),['Labiales','Cejas','Cuidado facial','Pestañas']);
 assert.equal(home.category('COSMÉTICOS'),'Cosméticos');
});
test('ofertas desactivadas por defecto y configuraciones independientes acotadas',()=>{
 assert.equal(home.settings().offers,false);assert.equal(home.settings().arrivals,true);assert.equal(home.settings().brandEnabled,true);
 const c=home.settings({offers:true,arrivals:false,offersSeconds:1000,arrivalsSeconds:0,speed:-2,heroSeconds:100,offersDirection:'right',bg:'url(javascript:x)',fg:'#112233'});
 assert.equal(c.offers,true);assert.equal(c.arrivals,false);assert.equal(c.offersSeconds,30);assert.equal(c.arrivalsSeconds,2);assert.equal(c.heroSeconds,30);assert.equal(c.offersDirection,'right');
 // La franja promocional se retiró: sus campos antiguos no se vuelven a publicar.
 for(const key of ['promo','messages','speed','direction','bg','fg'])assert.equal(c[key],undefined,key);
 assert.equal(home.promo,undefined);
});
test('configuración de locales conserva solo enlaces HTTPS y no publica datos no previstos',()=>{
 const c=home.settings({locations:[{name:'Tienda',photos:['https://example.com/1.jpg','javascript:alert(1)','http://example.com/2.jpg'],maps:'https://maps.google.com/?q=local',instagram:'javascript:alert(1)',secret:'no'}]});
 assert.deepEqual(c.locations[0].photos,['https://example.com/1.jpg']);assert.equal(c.locations[0].instagram,'');assert.equal(c.locations[0].secret,undefined);assert.equal(c.locations[0].maps,'https://maps.google.com/?q=local');
});
test('carrusel avanza hasta la última posición, vuelve al inicio y retrocede sin nuevas filas',()=>{
 const track={scrollWidth:600,clientWidth:200,scrollLeft:0,firstElementChild:{getBoundingClientRect:()=>({width:150})},scrollTo({left}){this.scrollLeft=left;}};const prev={},next={};
 home.carousel(track,prev,next,{auto:false,arrows:true,seconds:5});
 next.onclick();assert.equal(track.scrollLeft,162);next.onclick();assert.equal(track.scrollLeft,324);next.onclick();assert.equal(track.scrollLeft,400);next.onclick();assert.equal(track.scrollLeft,0);prev.onclick();assert.equal(track.scrollLeft,400);
 assert.match(css,/flex-wrap:nowrap!important/);
});
test('sin franja promocional; banner de foto antes de familias y ofertas antes del catálogo',()=>{
 assert.equal(index.indexOf('id="crisPromo"'),-1);
 assert.doesNotMatch(index+admin+css,/crisPromo|cris-promo|CrisHome\.promo|home_promo|homePromoPreview/);
 assert.ok(index.indexOf('id="brandLogoImg"')<index.indexOf('id="dailyProductsSection"'));
 assert.ok(index.indexOf('id="dailyProductsSection"')<index.indexOf('id="desktopFamilyNav"'));
 assert.ok(index.indexOf('id="homeOffers"')<index.indexOf('id="catalogSection"'));
 const hero=index.slice(index.indexOf('async function renderFeaturedProductsCarousel()'),index.indexOf('function homeCard('));assert.doesNotMatch(hero,/BELLEZA QUE TE INSPIRA|Tu tienda favorita/);
 assert.match(index,/section\.hidden=!c\.offers\|\|!products\.length/);assert.match(css,/\.cris-home-section\[hidden\]\{display:none!important/);
});
test('nuevas configuraciones guardadas por administrador en documento existente, sin credenciales',()=>{
 const save=admin.slice(admin.indexOf("document.getElementById('homeSaveDesign').onclick"),admin.indexOf('let heroPhotoDraft'));
 assert.match(save,/adminAccess\?\.require\(\)/);assert.match(save,/setDoc\(doc\(db,'catalogConfig','storefront'\),\{homeDesign:normalized\},\{merge:true\}\)/);
 assert.match(admin,/data-admin-go="settings" data-admin-target="settings-home-design"/);
 assert.match(admin,/data-admin-go="settings" data-admin-target="settings-hero-photos"/);
 const editor=admin.slice(admin.indexOf('let homeLocationRows'),admin.indexOf('function subscribeAdminStorefrontSettings()'));
 assert.doesNotMatch(editor,/deleteDoc\(|destroy\(|deleteCloudinary/);
});
test('marcas siguen buscando por el campo marca y por nombre, y se conservan sus fotos',()=>{
 assert.match(index,/\[p\.brand, p\.name\]\.some\(value => normalizeBrandKey\(value\)\.includes\(brandQuery\)\)/);
 assert.match(css,/mix-blend-mode:multiply/);
 assert.match(index,/brandMarqueeFraction \+= elapsed/);
});
test('nuevos ingresos excluyen productos agotados o archivados y respetan los 30 días',()=>{
 const code=index.match(/function homeEligible\(p\)\{[^\n]+\}/)[0];
 const context={window:{isPubliclyEligibleRelatedProduct:p=>!p.archived}};vm.runInNewContext(code,context);
 assert.equal(context.homeEligible({stock:0}),false);assert.equal(context.homeEligible({stock:5,archived:true}),false);assert.equal(context.homeEligible({stock:5}),true);
 const {isProductNew}=require('../public/product-newness.js');const now=Date.now();assert.equal(isProductNew({createdAt:now-30*86400000},now),false);assert.equal(isProductNew({createdAt:now-31*86400000,lastRestockedAt:now-86400000},now),true);
});
