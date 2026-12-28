// Défi de 24 h : 60 $ fictifs par robot, vrais prix du Bitcoin, bougies de 15 minutes.
// Règles fixées avant le départ, jamais retouchées pendant le défi.
const PAS=900,DEPART=1798481700,FIN=DEPART+86400,FRAIS=.001,CHAUFFE=97; // départ : 28 décembre 2026 à 19 h 15 (Paris)
const moy=(c,i,n)=>{let s=0;for(let k=i-n+1;k<=i;k++)s+=c[k][4];return s/n};
const haut=(c,i,n)=>{let m=-1/0;for(let k=i-n;k<i;k++)m=Math.max(m,c[k][2]);return m},bas=(c,i,n)=>{let m=1/0;for(let k=i-n;k<i;k++)m=Math.min(m,c[k][3]);return m};
// choix(c,i,s) : c = bougies, i = dernière bougie fermée, s = pari en cours (1 hausse, -1 baisse, 0 rien). Rend le pari voulu.
const ROBOTS=[
 {nom:'Tendance',txt:'Suit le mouvement des 12 dernières heures',lev:2,stop:.02,choix:(c,i,s)=>{const e=c[i][4]/moy(c,i,48)-1;return e>.004?1:e<-.004?-1:s}},
 {nom:'Rebond',txt:'Parie que le prix revient après un excès',lev:2,stop:.02,choix:(c,i,s)=>{const e=c[i][4]/moy(c,i,48)-1;return s>0?(e>=0?0:1):s<0?(e<=0?0:-1):e<-.012?1:e>.012?-1:0}},
 {nom:'Cassure',txt:'Attend un record sur 24 heures, puis le suit',lev:2,stop:.02,choix:(c,i,s)=>{const p=c[i][4];if(p>haut(c,i,96))return 1;if(p<bas(c,i,96))return -1;return s>0&&p<bas(c,i,32)?0:s<0&&p>haut(c,i,32)?0:s}},
 {nom:'La vidéo (40x)',txt:'Suit la tendance avec un levier de 40',lev:40,stop:.005,choix:(c,i)=>c[i][4]>=moy(c,i,48)?1:-1},
 {nom:'Ne rien faire',txt:'Achète 60 $ de Bitcoin et attend',garde:true}];
// Joue de la bougie a (ouverture) jusqu'à la bougie b comprise. vif = la bougie b n'est pas fermée.
function jouer(c,R,a,b,vif){
  if(R.garde){const p0=c[a][1];return{total:60*c[b][4]/p0*(1-FRAIS)*(1-FRAIS),pos:null,coups:[],courbe:[60,...c.slice(a,b+1).map(x=>60*x[4]/p0*(1-FRAIS)*(1-FRAIS))]}}
  let arg=60,pos=null;const coups=[],courbe=[60];
  const val=p=>pos?Math.max(0,pos.m+pos.n*(p/pos.p-1)*pos.s-2*FRAIS*pos.n):0;
  const ouvre=(s,p,t)=>{if(!s||arg<1)return;const m=arg/2;arg-=m;pos={m,n:m*R.lev,s,p,t,st:p*(1-s*R.stop)}};
  const ferme=(p,t,why)=>{const v=val(p);coups.push({...pos,q:p,fin:t,g:v-pos.m,why});arg+=v;pos=null};
  ouvre(R.choix(c,a-1,0),c[a][1],c[a][0]);
  for(let i=a;i<=b;i++){
    const [t,o,h,l,f]=c[i];
    if(pos&&((pos.s>0?l:h)-pos.st)*pos.s<=0)ferme((o-pos.st)*pos.s<0?o:pos.st,t+PAS,'stop');
    if(!(vif&&i===b)&&i<b){const s=R.choix(c,i,pos?pos.s:0);if(pos&&pos.s!==s)ferme(f,t+PAS,'signal');if(!pos)ouvre(s,f,t+PAS)}
    courbe.push(arg+val(f));
  }
  return{total:arg+val(c[b][4]),pos,coups,courbe};
}
