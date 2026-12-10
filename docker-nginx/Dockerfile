# Estágio de produção do Nginx - proxy reverso com headers de segurança
FROM nginx:stable-alpine AS production-stage

# Copiar configuração de segurança personalizada
COPY nginx.conf /etc/nginx/conf.d/default.conf

# Expor porta 80 para o tráfego HTTP
EXPOSE 80

# Iniciar Nginx
CMD ["nginx", "-g", "daemon off;"]