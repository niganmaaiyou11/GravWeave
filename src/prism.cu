// Same four-edge finite-strike integral as kernel.rs. Coordinates in metres.
__device__ double coefficient(const double *v,int row,int cell,int mag){
 int nx=v[0],ny=v[1],s=52+3*row;
 double x=v[s]-v[3]-(cell%nx)*v[6], y=v[s+1]-v[4]-(cell/nx%ny)*v[7];
 double z=v[s+2]-v[5]+(cell/(nx*ny))*v[8],value=0,wind=0;
 for(int j=0;j<4;j++){
  const double *e=v+12+10*j;
  double dx=x-e[0],dz=z-e[1],a=dx*e[3]+dz*e[4],b=dx*e[4]-dz*e[3],c=e[2]-a;
  double phi=atan2(b*e[2],b*b-a*c),r=a*a+b*b+1e-24,t=c*c+b*b+1e-24;
  wind+=phi;
  if(ny==1){
   double l=.5*log(r),q=.5*log(t);
   value+=mag?e[6]*(l-q)+e[7]*phi:e[5]*(c*q+a*l+b*phi-e[2]);
  }else for(int k=0;k<2;k++){
   double h=k?v[7]-y:y,d=sqrt(b*b+h*h+1e-24);
   double near=asinh(h/sqrt(r)),far=asinh(h/sqrt(t)),edge=asinh(a/d)+asinh(c/d);
   double omega=b==0?0:copysign(1.,b)*(atan2(a*h,fabs(b)*sqrt(r+h*h))+atan2(c*h,fabs(b)*sqrt(t+h*h)));
   value+=mag?.5*(e[6]*(far-near)+e[7]*omega+e[8]*(k?edge:-edge)-e[9]*(omega-(h==0?0:copysign(1.,h))*phi)):
       -.5*e[5]*(a*near+c*far+h*edge-b*omega);
  }
 }
 double weight=ny==1?1:(y<0||y>v[7]?0:(y==0||y==v[7]?.5:1));
 return value+(mag?weight*floor(.5-wind/6.283185307179586)*v[9]:0);
}
extern "C" __global__ void product(const double *v,const unsigned long long *cells,const double *sigma,
 const double *input,double *out,int inner,int mode,int mag,int start){
 __shared__ double sums[128];
 int i=blockIdx.x+start,t=threadIdx.x;
 double acc=0;
 for(int j=t;j<inner;j+=128){
  int row=mode?j:i,col=mode?i:j;
  double a=coefficient(v,row,cells[col],mag)/sigma[row];
  acc+=a*(mode==2?a:input[j]);
 }
 sums[t]=acc;__syncthreads();
 for(int stride=64;stride;stride/=2){
  if(t<stride)sums[t]+=sums[t+stride];
  __syncthreads();
 }
 if(t==0)out[i]=sums[0];
}

__device__ double pdot(const double *a,const double *b){
 return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
}
// One exterior station per thread. Geometry, normals and edge factors are precomputed in NED.
extern "C" __global__ void polycalc(const double *data,double *result,int first,int end){
 int index=first+blockIdx.x*blockDim.x+threadIdx.x;
 if(index>=end)return;
 double *out=result+8*index;
 for(int k=0;k<8;k++)out[k]=0;
 const double *s=data+5+3*index;
 const double *p=data+5+3*int(data[0]);
 for(int b=0;b<int(data[1]);b++){
  int nf=int(p[0]);double rho=p[1],m[3]={p[2],p[3],p[4]};p+=5;
  double h[9]={},solid=0,down=0;
  for(int f=0;f<nf;f++,p+=24){
   double v[3][3],d[3];
   for(int i=0;i<3;i++){
    for(int j=0;j<3;j++)v[i][j]=p[3*i+j]-s[j];
    d[i]=sqrt(pdot(v[i],v[i]));
   }
   double cross[3];
   for(int i=0;i<3;i++){int j=(i+1)%3,k=(i+2)%3;cross[i]=v[1][j]*v[2][k]-v[1][k]*v[2][j];}
   double omega=2*atan2(pdot(v[0],cross),d[0]*d[1]*d[2]+d[0]*pdot(v[1],v[2])+d[1]*pdot(v[0],v[2])+d[2]*pdot(v[0],v[1]));
   solid+=omega;
   const double *normal=p+9;
   double pot=-pdot(normal,v[0])*omega,row[3];
   for(int j=0;j<3;j++)row[j]=-normal[j]*omega;
   for(int i=0;i<3;i++){
    const double *edge=p+12+4*i;
    double gap=d[i]+d[(i+1)%3]-edge[0];
    if(gap<=1e-13*edge[0]){out[0]=nan("");return;}
    double l=log1p(2*edge[0]/gap);
    pot+=pdot(v[i],edge+1)*l;
    for(int j=0;j<3;j++)row[j]+=edge[j+1]*l;
   }
   down-=normal[2]*pot;
   for(int j=0;j<9;j++)h[j]+=normal[j/3]*row[j%3];
  }
  if(fabs(solid)>1e-5){out[0]=nan("");return;}
  out[0]+=6.67430e-6*rho*down;
  for(int i=0;i<9;i++)out[1]+=100*data[2+i/3]*h[i]*m[i%3];
  int ids[6]={0,1,2,4,5,8};
  for(int j=0;j<6;j++)out[j+2]+=.066743*rho*h[ids[j]];
 }
}
